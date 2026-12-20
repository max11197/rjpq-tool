// 更新 index.html 內本站 JS / CSS 網址的版本號（?v=），讓瀏覽器在改版後重新下載。
// GitHub Pages 對所有檔案快取 10 分鐘，不換網址時可能拿到新的 index.html 配舊的 JS。
// 用法：npm run bump（合併到 main 前執行）；版本號為當下時間 YYYYMMDDHHmm。
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'index.html');
const d = new Date();
const pad = n => String(n).padStart(2, '0');
const version = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;

const html = fs.readFileSync(file, 'utf8');
let count = 0;
// 只處理相對路徑（本站檔案），CDN 網址不動
const out = html.replace(/((?:src|href)=")((?:\.\/)?(?:js|css)\/[\w.-]+\.(?:js|css))(?:\?v=[\w.-]*)?(")/g,
    (_, pre, url, post) => { count++; return `${pre}${url}?v=${version}${post}`; });
fs.writeFileSync(file, out);
console.log(`已更新 ${count} 個檔案網址，版本 ${version}`);
