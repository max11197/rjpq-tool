/* =========================================================
   語音輸入（Web Speech API）
   依序模式：只說平台號碼 1~4，直接填入本機選取玩家的下一個未知層。
   撤銷、修改、打 X 一律用滑鼠或手機操作。
   只在本機辨識、只寫入 selectedColor，再透過 sendToRoom 同步。
   ========================================================= */

const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
// 暫時隱藏語音功能（Chrome 辨識服務會卡死，見 git log）；改回 false 即可恢復
const VOICE_HIDDEN = true;
const VOICE_SUPPORTED = !VOICE_HIDDEN && !!SpeechRecognitionImpl;
const VOICE_UNSUPPORTED_MSG = "此瀏覽器不支援語音辨識，請使用 Chrome 或 Edge";

const VOICE_STORAGE = {
    lang: 'rjpq.voiceLang',
    delay: 'rjpq.voiceDelay',
    threshold: 'rjpq.voiceThreshold',
    wakeWord: 'rjpq.voiceWakeWord',
    debug: 'rjpq.voiceDebug'
};
const VOICE_DELAY_RANGE = { min: 300, max: 3000, default: 800 };
const VOICE_THRESHOLD_RANGE = { min: 0, max: 100, default: 25 }; // 0 = 關閉音量門檻
const VOICE_RESTART_MS = 50;
const VOICE_STALL_MS = 5000;         // 有人說話後這麼久都沒有任何辨識結果，視為卡住並重啟
const VOICE_STALL_TAIL_MS = 1500;    // 上一個結果之後這段時間內的音量算是上一句的尾巴，不算新的說話
const VOICE_IDLE_RESTART_MS = 60000; // 完全沒有辨識事件這麼久，也重啟一次
const VOICE_SPEECH_LEVEL = 30;       // 音量門檻關閉時，判斷「有人在說話」用的音量
const VOICE_MAX_ALTERNATIVES = 5;    // 每段辨識結果要求的候選數
const VOICE_NETWORK_RETRY_MAX = 5;
const VOICE_LEVEL_HISTORY_MS = 10000;
const VOICE_ONSET_MARGIN_MS = 1500; // 第一個辨識結果之前多少時間內的音量也算進這句話
const VOICE_METER_STALE_MS = 1000;  // 超過這段時間沒收到音量，視為音量偵測未運作

const voiceSettings = loadVoiceSettings();

let voiceEnabled = false;
let recognition = null;
let voiceRestartTimer = null;
let voiceRestartAt = 0;      // 預定重啟時間（背景分頁計時器會被延後，音量取樣時也會檢查）
let voiceNetworkRetries = 0;
let voiceStallRestarts = 0;  // 連續因「有聲音沒結果」重啟的次數
let voiceNextRestartMs = VOICE_RESTART_MS;
let voiceLastRecEventAt = 0; // 最近一次收到任何辨識事件的時間（卡住偵測用）
let voiceLastResultAt = 0;   // 最近一次收到辨識結果（或辨識開始）的時間（卡住偵測用）
let voiceWatchdogTimer = null;

// 輸入延遲：停頓 voiceDelay 毫秒才執行緩衝區
// 每段辨識結果保留多個候選（依可信度排序），執行時由 RJPQ.chooseVoiceAnswer 挑選
let voiceSegments = [];      // final 結果：string[][]
let voiceInterimSegs = [];   // 目前的 interim 結果：string[][]
let voiceInterimLast = null; // 目前 interim 最後一段：{ index, text }（text 為第一候選）
// interim 提前執行後不重啟辨識（重啟期間說的話會漏掉），改記住已執行到哪一段：
// 同一段之後才到的 final 只取多出來的部分，避免重複執行
let voiceConsumed = null;    // { index, text }
let voiceDeadline = 0;     // 0 = 沒有等待中的緩衝
let voiceFlushTimer = null;
let voiceUtteranceStart = 0;
let voiceLastFlushAt = 0;

// 音量偵測
let voiceMeter = null;     // { stream, ctx }
let voiceLevel = 0;        // 最新音量 0~100
let voiceLevelAt = 0;      // 最近一次收到音量的時間
const voiceLevelHistory = []; // [時間, 音量]

/* ---------- 設定 ---------- */

function loadVoiceSettings() {
    const num = (key, range) => {
        const v = Number(localStorage.getItem(key));
        return localStorage.getItem(key) !== null && Number.isFinite(v)
            ? Math.min(range.max, Math.max(range.min, v)) : range.default;
    };
    let wake = { enabled: false, word: "標記" };
    try {
        const saved = JSON.parse(localStorage.getItem(VOICE_STORAGE.wakeWord));
        if (saved && typeof saved === 'object') wake = { enabled: !!saved.enabled, word: String(saved.word ?? "") };
    } catch (e) { /* 使用預設值 */ }
    return {
        lang: localStorage.getItem(VOICE_STORAGE.lang) === 'en-US' ? 'en-US' : 'zh-TW',
        delay: num(VOICE_STORAGE.delay, VOICE_DELAY_RANGE),
        threshold: num(VOICE_STORAGE.threshold, VOICE_THRESHOLD_RANGE),
        wake
    };
}

function saveVoiceSettings() {
    localStorage.setItem(VOICE_STORAGE.lang, voiceSettings.lang);
    localStorage.setItem(VOICE_STORAGE.delay, String(voiceSettings.delay));
    localStorage.setItem(VOICE_STORAGE.threshold, String(voiceSettings.threshold));
    localStorage.setItem(VOICE_STORAGE.wakeWord, JSON.stringify(voiceSettings.wake));
}

function setVoiceLang(lang) {
    voiceSettings.lang = lang === 'en-US' ? 'en-US' : 'zh-TW';
    saveVoiceSettings();
    // 辨識中則重新開始，onend 會以新語言自動 start()
    if (voiceEnabled) restartRecognition("切換語言");
}

/** 由滑桿或數字欄位設定延遲／門檻，並同步另一個輸入元件 */
function setVoiceDelay(value) {
    voiceSettings.delay = clampSetting(value, VOICE_DELAY_RANGE);
    saveVoiceSettings();
    syncVoiceSettingInputs();
}

function setVoiceThreshold(value) {
    voiceSettings.threshold = clampSetting(value, VOICE_THRESHOLD_RANGE);
    saveVoiceSettings();
    syncVoiceSettingInputs();
    syncPopupVoice();
}

function clampSetting(value, range) {
    const v = Math.round(Number(value));
    return Number.isFinite(v) ? Math.min(range.max, Math.max(range.min, v)) : range.default;
}

function setVoiceWakeWord(enabled, word) {
    voiceSettings.wake = { enabled: !!enabled, word: String(word ?? "").trim() };
    saveVoiceSettings();
}

function isVoiceDebug() {
    return !!localStorage.getItem(VOICE_STORAGE.debug);
}

/* ---------- 開關 ---------- */

function toggleVoice(win = window) {
    if (VOICE_HIDDEN) return;
    if (voiceEnabled) stopVoice();
    else startVoice(win);
}

function startVoice(win = window) {
    if (isObserver || voiceEnabled) return;
    if (!VOICE_SUPPORTED) {
        win.alert(VOICE_UNSUPPORTED_MSG);
        return;
    }
    if (selectedColor === -1) {
        win.alert("請先選擇一個玩家位置");
        return;
    }

    voiceEnabled = true;
    voiceNetworkRetries = 0;
    voiceNextRestartMs = VOICE_RESTART_MS;
    voiceStallRestarts = 0;
    resetVoiceBuffer();
    startRecognition();
    startVoiceMeter();
    voiceWatchdogTimer = setInterval(checkVoiceStall, 1000);
    setVoiceStatus("🎤 收音中：爬上一層後說出平台號碼 1～4，會填入你的下一個未知層", "listening");
    renderVoiceUI();
}

function stopVoice(statusText = "語音輸入已關閉", statusKind = "") {
    voiceEnabled = false;
    if (voiceRestartTimer) clearTimeout(voiceRestartTimer);
    voiceRestartTimer = null;
    voiceRestartAt = 0;
    if (voiceWatchdogTimer) clearInterval(voiceWatchdogTimer);
    voiceWatchdogTimer = null;
    discardRecognition();
    stopVoiceMeter();
    resetVoiceBuffer();
    setVoiceStatus(statusText, statusKind);
    renderVoiceUI();
}

/* ---------- 辨識 ---------- */

function voiceDebugLog(...args) {
    if (isVoiceDebug()) console.log("[voice]", ...args);
}

/**
 * 每次都建立新的辨識物件：重複對同一個物件 start() 時，
 * Chrome 偶爾會停止回傳結果、也不再觸發 onend，造成「卡住」。
 */
function startRecognition() {
    discardRecognition();
    const rec = new SpeechRecognitionImpl();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = VOICE_MAX_ALTERNATIVES;
    rec.lang = voiceSettings.lang;
    const alive = (name, detail) => {
        if (rec !== recognition) return false;
        voiceLastRecEventAt = Date.now();
        voiceDebugLog(name, ...(detail !== undefined ? [detail] : []));
        return true;
    };
    rec.onstart = () => alive("start");
    rec.onaudiostart = () => alive("audiostart");
    rec.onspeechstart = () => alive("speechstart");
    rec.onspeechend = () => alive("speechend");
    rec.onresult = (e) => { if (alive("result")) handleVoiceResult(e); };
    rec.onerror = (e) => { if (alive("error", e.error)) handleVoiceError(e); };
    rec.onend = () => { if (alive("end")) handleVoiceEnd(); };
    recognition = rec;
    voiceConsumed = null;
    voiceLastRecEventAt = voiceLastResultAt = Date.now();
    try {
        rec.start();
    } catch (e) {
        console.warn("語音辨識啟動失敗", e);
        scheduleRecognitionRestart();
    }
}

/** 丟棄目前的辨識物件：先解除事件再 abort，之後它的任何事件都不會被處理 */
function discardRecognition() {
    const rec = recognition;
    if (!rec) return;
    recognition = null;
    rec.onstart = rec.onaudiostart = rec.onspeechstart = rec.onspeechend = null;
    rec.onresult = rec.onerror = rec.onend = null;
    try { rec.abort(); } catch (e) { /* 忽略 */ }
}

/** 立即丟棄目前的辨識，稍後以新物件重新開始 */
function restartRecognition(reason, stalled = false) {
    if (!voiceEnabled) return;
    voiceDebugLog("restart:", reason);
    discardRecognition();
    if (stalled) {
        // 連續重啟仍沒有任何結果（log 只有 start/audiostart、沒有 speechstart）：
        // 辨識服務可能卡在舊的音訊連線，拉長間隔，並放掉第二路麥克風讓辨識獨佔後重開
        voiceStallRestarts++;
        voiceNextRestartMs = Math.min(500 * 2 ** (voiceStallRestarts - 1), 4000);
        if (voiceStallRestarts >= 2) {
            stopVoiceMeter();
            setTimeout(() => { if (voiceEnabled) startVoiceMeter(); }, voiceNextRestartMs + 500);
        }
    }
    scheduleRecognitionRestart();
}

/**
 * 卡住偵測：有人說話後 VOICE_STALL_MS 都沒有辨識「結果」就重啟
 * （Chrome 卡住時可能仍持續送 speechstart/speechend，所以只看結果），
 * 太久完全沒事件也重啟。
 */
function checkVoiceStall() {
    if (!voiceEnabled || voiceRestartTimer) return;
    const now = Date.now();
    if (now - voiceLastRecEventAt > VOICE_IDLE_RESTART_MS) {
        restartRecognition("長時間沒有辨識事件");
        return;
    }
    if (!isVoiceMeterLive()) return;
    const speechLevel = voiceSettings.threshold > 0 ? voiceSettings.threshold : VOICE_SPEECH_LEVEL;
    const spokeAt = voiceFirstLoudSince(voiceLastResultAt + VOICE_STALL_TAIL_MS, speechLevel);
    if (spokeAt && now - spokeAt > VOICE_STALL_MS) {
        restartRecognition("有聲音但沒有辨識結果", true);
    }
}

/** 單一辨識結果的所有候選文字 */
function resultAlternatives(result) {
    const alts = [];
    for (let j = 0; j < result.length; j++) {
        const t = String(result[j].transcript || "").trim();
        if (t && !alts.includes(t)) alts.push(t);
    }
    return alts;
}

/** 各段第一候選串起來，用於顯示 */
function topVoiceText(segments) {
    return segments.map(alts => alts[0] || "").join(" ").trim();
}

/**
 * 已提前執行過的段落：只保留以已執行文字開頭、且多出來的部分（之後接著說的話），
 * 其餘候選丟掉。回傳剩下的候選（可能為空）。
 */
function stripConsumedText(index, alts) {
    if (!voiceConsumed || index > voiceConsumed.index) return alts;
    if (index < voiceConsumed.index) return [];
    const done = voiceConsumed.text.replace(/\s+/g, "");
    const rest = [];
    for (const alt of alts) {
        const compact = alt.replace(/\s+/g, "");
        let r;
        if (compact.startsWith(done)) {
            r = compact.slice(done.length);
        } else {
            // 同一段繼續說時，Chrome 常會改寫前面已辨識的字（「一」→「1」、「以」），
            // 改比對解析後的平台序列，多出來的號碼才是新說的
            r = extraPlatformsText(done, compact);
            if (!r) voiceDebugLog("丟棄（與已執行文字不符）:", JSON.stringify(compact), "已執行:", JSON.stringify(done));
        }
        if (r && !rest.includes(r)) rest.push(r);
    }
    return rest;
}

/** current 解析出的平台序列若以 done 的序列開頭，回傳多出來的號碼（字串），否則 "" */
function extraPlatformsText(done, current) {
    const a = RJPQ.parseVoiceAnswers(done, { fuzzy: true });
    const b = RJPQ.parseVoiceAnswers(current, { fuzzy: true });
    if (!a.ok || !b.ok || b.platforms.length <= a.platforms.length) return "";
    if (!a.platforms.every((p, i) => p === b.platforms[i])) return "";
    return b.platforms.slice(a.platforms.length).join("");
}

function handleVoiceResult(e) {
    voiceStallRestarts = 0;
    voiceNetworkRetries = 0;
    voiceNextRestartMs = VOICE_RESTART_MS;
    voiceLastResultAt = Date.now();

    const interimSegs = [];
    let interimLast = null;
    for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const raw = resultAlternatives(result);
        const alts = stripConsumedText(i, raw);
        if (result.isFinal && voiceConsumed && i === voiceConsumed.index) {
            voiceDebugLog("final（已提前執行）:", JSON.stringify(raw), "剩餘:", JSON.stringify(alts));
            voiceConsumed = null; // 這段已定案，之後不會再更新
        }
        if (alts.length === 0) continue;
        if (result.isFinal) {
            voiceDebugLog("final:", JSON.stringify(alts), "confidence:", result[0].confidence);
            voiceSegments.push(alts);
        } else {
            interimSegs.push(alts);
            interimLast = { index: i, text: raw[0] };
        }
    }
    voiceInterimSegs = interimSegs;
    voiceInterimLast = interimLast;
    if (interimSegs.length) voiceDebugLog("interim:", JSON.stringify(interimSegs));

    // 任何結果（interim 或 final）都重新計時
    const now = Date.now();
    if (!voiceDeadline) voiceUtteranceStart = now;
    voiceDeadline = now + voiceSettings.delay;
    if (voiceFlushTimer) clearTimeout(voiceFlushTimer);
    voiceFlushTimer = setTimeout(checkVoiceFlush, voiceSettings.delay);

    const pending = topVoiceText([...voiceSegments, ...voiceInterimSegs]);
    if (pending) setVoiceStatus(`⏳ ${pending}…`, "pending");
}

function handleVoiceError(e) {
    switch (e.error) {
        case 'not-allowed':
        case 'service-not-allowed':
            stopVoice("❌ 無法使用麥克風：請允許麥克風權限，並以 https 或 localhost 開啟本頁", "error");
            showVoiceToast("🎤 無法使用麥克風，請允許權限並以 https 或 localhost 開啟", "error");
            break;
        case 'audio-capture':
            stopVoice("❌ 找不到麥克風", "error");
            break;
        case 'language-not-supported':
            stopVoice("❌ 瀏覽器不支援此辨識語言", "error");
            break;
        case 'network':
            voiceNetworkRetries++;
            if (voiceNetworkRetries > VOICE_NETWORK_RETRY_MAX) {
                stopVoice("❌ 語音辨識需要網路連線，重試多次仍失敗，已關閉", "error");
                return;
            }
            voiceNextRestartMs = 1000 * 2 ** (voiceNetworkRetries - 1);
            setVoiceStatus(`⚠ 語音辨識需要網路連線，${voiceNextRestartMs / 1000} 秒後重試（${voiceNetworkRetries}/${VOICE_NETWORK_RETRY_MAX}）`, "error");
            break;
        // no-speech / aborted：交給 onend 自動重新開始
    }
}

/** 瀏覽器約每分鐘或靜音一段時間會自動停止辨識，使用者未關閉就重新開始 */
function handleVoiceEnd() {
    if (!voiceEnabled) return;
    scheduleRecognitionRestart();
}

function scheduleRecognitionRestart() {
    if (voiceRestartTimer) clearTimeout(voiceRestartTimer);
    const delay = voiceNextRestartMs;
    voiceNextRestartMs = VOICE_RESTART_MS;
    voiceRestartAt = Date.now() + delay;
    voiceRestartTimer = setTimeout(runScheduledRestart, delay);
}

function runScheduledRestart() {
    if (voiceRestartTimer) clearTimeout(voiceRestartTimer);
    voiceRestartTimer = null;
    voiceRestartAt = 0;
    if (voiceEnabled) startRecognition();
}

/* ---------- 輸入延遲與執行 ---------- */

function resetVoiceBuffer() {
    voiceSegments = [];
    voiceInterimSegs = [];
    voiceInterimLast = null;
    voiceDeadline = 0;
    if (voiceFlushTimer) clearTimeout(voiceFlushTimer);
    voiceFlushTimer = null;
}

function currentWakeWord() {
    return voiceSettings.wake.enabled ? voiceSettings.wake.word : "";
}

/** 從多段候選挑出指令（先嚴格比對所有候選，再用讀音比對） */
function chooseFromSegments(segments) {
    return RJPQ.chooseVoiceAnswer(RJPQ.voiceCandidates(segments), { wakeWord: currentWakeWord() });
}

/**
 * 到期就執行；背景分頁的計時器可能被延後，因此音量取樣時也會呼叫。
 * Chrome 的 final 常在說完 1~2 秒後才來，所以 interim 停在同一段文字超過延遲、
 * 且能解析成指令時就直接執行，並記住執行到哪一段（voiceConsumed），
 * 之後才到的同一段 final 只取多出來的部分，避免重複執行；不重啟辨識，才能馬上接著說。
 */
function checkVoiceFlush() {
    if (!voiceDeadline) return;
    const remain = voiceDeadline - Date.now();
    if (remain > 5) {
        if (voiceFlushTimer) clearTimeout(voiceFlushTimer);
        voiceFlushTimer = setTimeout(checkVoiceFlush, remain);
        return;
    }
    if (voiceInterimSegs.length) {
        const segments = [...voiceSegments, ...voiceInterimSegs];
        const choice = chooseFromSegments(segments);
        if (choice.ok) {
            // 記住執行到哪一段，text 是該段完整的第一候選（含之前已執行的部分）
            if (voiceInterimLast) voiceConsumed = { ...voiceInterimLast };
            flushVoiceBuffer(choice, topVoiceText(segments));
            return;
        }
    }
    if (voiceSegments.length) flushVoiceBuffer(chooseFromSegments(voiceSegments), topVoiceText(voiceSegments));
    // 只有無法解析的 interim：等 final 到了會再計時
}

/**
 * 執行挑選結果（音量門檻、喚醒詞、解析失敗的提示也在這裡）。
 * @param {ReturnType<typeof RJPQ.chooseVoiceAnswer>} choice
 * @param {string} heard 第一候選文字，用於顯示
 */
function flushVoiceBuffer(choice, heard) {
    const now = Date.now();
    const since = Math.max(voiceLastFlushAt, voiceUtteranceStart - VOICE_ONSET_MARGIN_MS);
    const peak = voicePeakSince(since);
    voiceLastFlushAt = now;
    resetVoiceBuffer();
    if (!heard || !voiceEnabled) return;
    voiceDebugLog("execute:", JSON.stringify(choice), "peak:", peak);

    if (voiceSettings.threshold > 0 && isVoiceMeterLive() && peak < voiceSettings.threshold) {
        setVoiceStatus(`🔇 音量過低已忽略（可能是其他人的聲音）：${heard}`, "ignored");
        showVoiceToast("🔇 音量過低已忽略（可能是其他人的聲音）", "ignored");
        return;
    }
    if (choice.wakeMissing) {
        setVoiceStatus(`未以喚醒詞「${voiceSettings.wake.word}」開頭，已忽略：${heard}`, "ignored");
        return;
    }
    if (!choice.ok) {
        setVoiceStatus(`🎤 ${choice.reason}`, "error");
        showVoiceToast(`🎤 ${choice.reason}`, "error");
        return;
    }
    // 採用了非第一候選或讀音比對時，註明實際聽到的文字
    const note = choice.fuzzy || choice.text !== heard ? `（聽到「${choice.text}」）` : "";
    applyVoiceAnswersToBoard(choice.platforms, note);
}

/** 依序填入下一個未知層，只重繪一次，有變動的格子各送一次 UPDATE */
function applyVoiceAnswersToBoard(platforms, note = "") {
    if (isObserver || selectedColor === -1) return;

    const { results, changed } = RJPQ.applyVoiceAnswers({ roomData, xMarkData }, selectedColor, platforms);
    const filled = results.filter(r => r.layer !== null);
    const skipped = results.filter(r => r.layer === null);

    if (changed.length) {
        renderPlatforms();
        for (const index of changed) {
            sendToRoom({ type: 'UPDATE', index, value: roomData[index], xValue: xMarkData[index] });
        }
    }

    const parts = filled.map(r => `第${r.layer}層 ${r.platform}號` +
        (r.confirmed ? "（確認推算）" : "") +
        (r.overwrote !== null ? `（覆蓋玩家 ${r.overwrote + 1}）` : ""));
    if (skipped.length) parts.push(`路線已全部已知，未填入：${skipped.map(r => r.platform).join(" ")}`);

    const summary = `🎤 ${parts.join("、")}${note}`;
    const kind = filled.length ? "ok" : "ignored";
    setVoiceStatus(filled.length ? `✓ ${summary}` : summary, kind);
    showVoiceToast(summary, kind);
}

/* ---------- 音量門檻 ---------- */

// AudioWorklet 在音訊執行緒運作，背景分頁也不會被節流
const LEVEL_WORKLET_SRC = `
class RjpqLevelProcessor extends AudioWorkletProcessor {
    constructor() { super(); this.peak = 0; this.frames = 0; }
    process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (ch) {
            let sum = 0;
            for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
            const rms = Math.sqrt(sum / ch.length);
            if (rms > this.peak) this.peak = rms;
        }
        this.frames += 128;
        if (this.frames >= sampleRate / 20) {
            this.port.postMessage(this.peak);
            this.peak = 0;
            this.frames = 0;
        }
        return true;
    }
}
registerProcessor('rjpq-level', RjpqLevelProcessor);
`;

async function startVoiceMeter() {
    if (voiceMeter) return;
    const meter = { stream: null, ctx: null };
    voiceMeter = meter;
    try {
        meter.stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true }
        });
        if (voiceMeter !== meter) throw new Error("cancelled");

        meter.ctx = new AudioContext();
        const url = URL.createObjectURL(new Blob([LEVEL_WORKLET_SRC], { type: 'application/javascript' }));
        await meter.ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        if (voiceMeter !== meter) throw new Error("cancelled");

        const source = meter.ctx.createMediaStreamSource(meter.stream);
        const node = new AudioWorkletNode(meter.ctx, 'rjpq-level');
        const mute = meter.ctx.createGain();
        mute.gain.value = 0;
        source.connect(node).connect(mute).connect(meter.ctx.destination);
        node.port.onmessage = (e) => onVoiceLevel(rmsToLevel(e.data));
        if (meter.ctx.state !== 'running') await meter.ctx.resume().catch(() => { });
    } catch (e) {
        if (e.message === "cancelled") {
            closeVoiceMeter(meter);
            return;
        }
        console.warn("無法啟動音量偵測，音量門檻停用", e);
        if (voiceMeter === meter) {
            closeVoiceMeter(meter);
            voiceMeter = null;
            setVoiceStatus("⚠ 無法啟動音量偵測，本次不套用音量門檻", "error");
        }
    }
}

function stopVoiceMeter() {
    if (voiceMeter) closeVoiceMeter(voiceMeter);
    voiceMeter = null;
    voiceLevel = 0;
    voiceLevelAt = 0;
    voiceLevelHistory.length = 0;
    renderVoiceLevel();
}

function closeVoiceMeter(meter) {
    if (meter.stream) meter.stream.getTracks().forEach(t => t.stop());
    if (meter.ctx && meter.ctx.state !== 'closed') meter.ctx.close().catch(() => { });
}

/** RMS → 0~100（-60 dB 以下為 0，0 dB 為 100） */
function rmsToLevel(rms) {
    if (!(rms > 0)) return 0;
    const db = 20 * Math.log10(rms);
    return Math.max(0, Math.min(100, Math.round((db + 60) / 60 * 100)));
}

/** 每次取得音量時呼叫（約每 50ms） */
function onVoiceLevel(level) {
    const now = Date.now();
    voiceLevel = level;
    voiceLevelAt = now;
    voiceLevelHistory.push([now, level]);
    while (voiceLevelHistory.length && voiceLevelHistory[0][0] < now - VOICE_LEVEL_HISTORY_MS) {
        voiceLevelHistory.shift();
    }
    renderVoiceLevel();
    if (voiceDeadline && now >= voiceDeadline) checkVoiceFlush();
    if (voiceRestartTimer && now >= voiceRestartAt) runScheduledRestart();
    checkVoiceStall();
}

function isVoiceMeterLive() {
    return !!voiceMeter && Date.now() - voiceLevelAt < VOICE_METER_STALE_MS;
}

/** since 之後第一次達到 level 的時間，沒有則回傳 0 */
function voiceFirstLoudSince(since, level) {
    for (const [t, v] of voiceLevelHistory) {
        if (t >= since && v >= level) return t;
    }
    return 0;
}

function voicePeakSince(since) {
    let peak = 0;
    for (const [t, level] of voiceLevelHistory) {
        if (t >= since && level > peak) peak = level;
    }
    return peak;
}

/* ---------- 介面 ---------- */

let voiceStatusText = "";
let voiceStatusKind = "";

function setVoiceStatus(text, kind = "") {
    voiceStatusText = text;
    voiceStatusKind = kind;
    const el = document.getElementById('voice-status');
    if (el) {
        el.innerText = text;
        el.className = "voice-status" + (kind ? " " + kind : "");
    }
    syncPopupVoiceStatus();
}

/** 懸浮視窗的語音偵測列文字 */
function syncPopupVoiceStatus() {
    const win = getStatusWindow();
    const el = win && win.document.getElementById('pip-voice-status');
    if (!el) return;
    el.innerText = voiceStatusText;
    el.title = voiceStatusText;
    el.className = "pip-voice-status" + (voiceStatusKind ? " " + voiceStatusKind : "");
}

function renderVoiceUI() {
    const btn = document.getElementById('btnVoice');
    if (btn) {
        btn.classList.toggle('recording', voiceEnabled);
        btn.querySelector('.voice-btn-text').innerText = voiceEnabled ? "收音中 (V)" : "語音輸入 (V)";
    }
    const bar = document.getElementById('voice-controls');
    if (bar) bar.classList.toggle('active', voiceEnabled);
    syncPopupVoice();
}

function renderVoiceLevel() {
    const above = voiceSettings.threshold > 0 && voiceLevel >= voiceSettings.threshold;
    const bars = [document.getElementById('voiceLevelBar')];
    const win = getStatusWindow();
    if (win) bars.push(win.document.getElementById('pip-voice-level'));
    for (const bar of bars.filter(Boolean)) {
        bar.style.width = `${voiceLevel}%`;
        bar.classList.toggle('above', above);
    }
}

function syncVoiceSettingInputs() {
    const set = (id, v) => { const el = document.getElementById(id); if (el && el.value !== String(v)) el.value = v; };
    set('voiceLang', voiceSettings.lang);
    set('voiceDelayRange', voiceSettings.delay);
    set('voiceDelayInput', voiceSettings.delay);
    set('voiceThresholdRange', voiceSettings.threshold);
    set('voiceThresholdInput', voiceSettings.threshold);
    const mark = document.getElementById('voiceThresholdMark');
    if (mark) {
        mark.style.left = `${voiceSettings.threshold}%`;
        mark.style.display = voiceSettings.threshold > 0 ? 'block' : 'none';
    }
    renderVoiceLevel();
}

/** 懸浮視窗標題旁的收音指示 */
function syncPopupVoice() {
    const win = getStatusWindow();
    if (!win) return;
    const el = win.document.getElementById('pip-voice');
    if (!el) return;
    el.classList.toggle('hidden', !VOICE_SUPPORTED || isObserver);
    el.classList.toggle('on', voiceEnabled);
    el.replaceChildren();
    const dot = win.document.createElement('span');
    dot.className = 'rec-dot';
    el.append(dot, win.document.createTextNode(voiceEnabled ? "🎤 收音中" : "🎤 關"));

    const row = win.document.getElementById('pip-voice-row');
    if (row) row.classList.toggle('on', voiceEnabled && VOICE_SUPPORTED && !isObserver);
    const mark = win.document.getElementById('pip-voice-mark');
    if (mark) {
        mark.style.left = `${voiceSettings.threshold}%`;
        mark.style.display = voiceSettings.threshold > 0 ? 'block' : 'none';
    }
    syncPopupVoiceStatus();
    renderVoiceLevel();
}

function initVoiceUI() {
    const bar = document.getElementById('voice-controls');
    if (!bar) return;
    if (VOICE_HIDDEN) {
        bar.style.display = 'none';
        const intro = document.querySelector('.instruction-voice');
        if (intro) intro.style.display = 'none';
        const keyItem = [...document.querySelectorAll('.instruction-item')]
            .find(el => el.querySelector('.key')?.textContent.trim() === 'V');
        if (keyItem) keyItem.style.display = 'none';
        return;
    }

    const wakeChk = document.getElementById('voiceWakeEnabled');
    const wakeInput = document.getElementById('voiceWakeWord');
    wakeChk.checked = voiceSettings.wake.enabled;
    wakeInput.value = voiceSettings.wake.word;
    const updateWake = () => setVoiceWakeWord(wakeChk.checked, wakeInput.value);
    wakeChk.addEventListener('change', updateWake);
    wakeInput.addEventListener('input', updateWake);

    syncVoiceSettingInputs();

    if (!VOICE_SUPPORTED) {
        const btn = document.getElementById('btnVoice');
        btn.disabled = true;
        btn.title = VOICE_UNSUPPORTED_MSG;
        bar.title = VOICE_UNSUPPORTED_MSG;
        setVoiceStatus(VOICE_UNSUPPORTED_MSG, "error");
    } else {
        setVoiceStatus("選好玩家後按「語音輸入」或 V 鍵開始；建議戴耳機，避免收到隊友的聲音");
    }
    renderVoiceUI();
}

initVoiceUI();
