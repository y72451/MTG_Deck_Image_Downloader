// background.js
import JSZip from './lib/jszip-esm2015.js';
import { saveZipBlob } from './lib/indexeddb.js';

// 合併所有訊息監聽器
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log("Background 收到訊息:", message.action);
  
  if (message.action === "deck_ready") {
    console.log("準備開始下載");
    handleDownload(message, sender.tab?.id).catch(err => {
      console.error("無法下載牌組：", err);
    });
    sendResponse({ ok: true });
  }
  else if (message.action === "keep_alive") {
    sendResponse({ status: "ok" });
    // 使用 storage 記錄最後一次 ping 的時間
    const currentTime = Date.now();
    chrome.storage.local.set({ 
      lastPingTime: currentTime,
      backgroundActive: true 
    });
    console.log("Background: 記錄 ping 時間", currentTime);
  }
});

async function handleDownload({ cards, deckName, uploader, extraTextOption }, contentTabId) {
  const zip = new JSZip();
  const failedCards = [];
  let completed = 0;
  let safeDeckName = sanitize(deckName); 
  let extraText = extraTextOption || "";
  if (extraText == "DeckName") {
    extraText = deckName
  }
  else if (extraText == "Uploader") {
    extraText = uploader
  }
  const extraSuffix = extraText ? `_${sanitize(extraText)}` : "";
  const quantitiesByName = new Map();
  const cardEntries = cards.map(card => {
    const count = Math.max(card.quantity || 1, 1);
    quantitiesByName.set(card.name, (quantitiesByName.get(card.name) || 0) + count);
    return { card, count };
  });
  const total = cardEntries.reduce((sum, { count }) => sum + count, 0);
  const nextCopyByName = new Map();
  const usedFilenames = new Set();

  if (total > 0) {
    chrome.runtime.sendMessage({ action: "progress", completed, total });
  }

  for (const { card, count } of cardEntries) {
    try {
      const res = await fetch(`https://api.scryfall.com/cards/${card.scryfall_id}`);
      const data = await res.json();
      const images = [];

      if (data.image_uris?.png) {
        images.push({ url: data.image_uris.png, suffix: "" });
      } else if (data.card_faces) {
        data.card_faces.forEach((face, index) => {
          if (face.image_uris?.png) {
            images.push({ url: face.image_uris.png, suffix: `_face${index + 1}` });
          }
        });
      }
      if (images.length === 0) {
        failedCards.push(card.name);
        continue;
      }

      const safeName = sanitize(card.name);
      for (const img of images) {
        const imgResp = await fetch(img.url);
        if (!imgResp.ok) throw new Error(`卡圖下載失敗：HTTP ${imgResp.status}`);
        img.blob = await imgResp.blob();
      }

      let copy = nextCopyByName.get(card.name) ?? (quantitiesByName.get(card.name) > 1 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        let filenames;
        do {
          const copySuffix = copy === 0 ? "" : `_${copy}`;
          filenames = images.map(img => `${safeName}${img.suffix}${extraSuffix}${copySuffix}.png`);
          copy++;
        } while (filenames.some(filename => usedFilenames.has(filename.toLowerCase())));

        filenames.forEach((filename, index) => {
          zip.file(filename, images[index].blob);
          usedFilenames.add(filename.toLowerCase());
        });
      }
      nextCopyByName.set(card.name, copy);
      completed += count;
    } catch (err) {
      console.warn("下載失敗:", card.name);
      failedCards.push(card.name);
    }

    chrome.runtime.sendMessage({ action: "progress", completed, total });
    await delay(100);
  }

  if (failedCards.length > 0) {
    const failText = failedCards.join("\n");
    zip.file("failures.txt", failText);
  }
  console.log("開始打包與下載 zip...");

  let content;
  try {
    //console.log("files to zip:", Object.keys(zip.files));
    chrome.runtime.sendMessage({ action: "ZIP_BUILDING" });
    if (contentTabId != null) {
      try { chrome.tabs.sendMessage(contentTabId, { action: "ZIP_BUILDING" }); } catch (e) { console.warn("tabs.sendMessage ZIP_BUILDING 失敗:", e); }
    }
    SetZipSatus("ZIP_BUILDING");
    //chrome.storage.local.get(null, console.log)
    content = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE", // 確保壓縮模式存在
      compressionOptions: { level: 6 }
    });
    console.log("zip.generateAsync 完成");
    await saveZipBlob(safeDeckName, content); // 存進 IndexedDB
    console.log("zip存入IndexedDB");
    SetZipSatus("ZIP_READY", safeDeckName);

    chrome.runtime.sendMessage({ action: 'ZIP_READY', name: safeDeckName }); // 通知 popup
    if (contentTabId != null) {
      try { chrome.tabs.sendMessage(contentTabId, { action: 'ZIP_READY', name: safeDeckName }); } catch (e) { console.warn("tabs.sendMessage ZIP_READY 失敗:", e); }
    }
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icon.png",
      title: "牌組壓縮完成",
      message: "壓縮已完成，請開啟擴充功能以開始下載。",
      priority: 2
    });
  } catch (err) {
    console.error("壓縮出錯:", err);
  }
}

function sanitize(name) {
  return name.replace(/[<>:"/\\|?*]+/g, "_");
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function SetZipSatus(status, zipName) {
  chrome.storage.local.set({
    zipStatus: status,
    zipName: zipName
  })
}
