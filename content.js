
// 手動注入與 manifest 自動注入可能在同一分頁先後執行。
var deckMessageListener;
if (!deckMessageListener) {
  deckMessageListener = handleDeckMessage;
  chrome.runtime.onMessage.addListener(deckMessageListener);
}

function handleDeckMessage(message, sender, sendResponse) {
  console.log("Content get msg:"+message.action);
    
  if (message.action === "start_fetch") {
    fetchDeckData(message.extraTextOption).then(
      () => sendResponse({ ok: true }),
      err => {
        console.error("讀取牌組失敗：", err);
        sendResponse({ ok: false, error: "讀取牌組失敗，請確認牌組可正常開啟後再試。" });
      }
    );
    return true;
  }
  else if (message.action === "ZIP_BUILDING") {
    // 顯示提示：正在壓縮中
    startPingBackgroundWhileZipping();
  }
  else if (message.action === "ZIP_READY") {
    stopPingBackground();
  }
}



async function fetchDeckData(extraTextOption) {
  const { protocol, hostname, pathname } = window.location;
  let deckInfo;
  if (protocol === "https:" && hostname === "moxfield.com") {
    deckInfo = await fetchFromMoxfield(pathname);
  } else if (protocol === "https:" && hostname === "archidekt.com") {
    deckInfo = await fetchFromArchidekt(pathname);
  } else {
    throw new Error("不支援的網站");
  }

  if (!deckInfo.deckName) {
    throw new Error("牌組資料缺少名稱");
  }

  const result = await chrome.runtime.sendMessage({
    action: "deck_ready",
    ...deckInfo,
    extraTextOption,
  });
  if (!result?.ok) throw new Error("背景程式未接受牌組資料");
}
async function fetchFromMoxfield(pathname) {
  console.log("讀取moxfield");
  const match = pathname.match(/^\/decks\/([a-zA-Z0-9_-]+)(?:\/|$)/);
  if (!match) {
    throw new Error("無法識別 Moxfield 牌組 ID");
  }

  const deckId = match[1];
  const apiUrl = `https://api2.moxfield.com/v2/decks/all/${deckId}`;

  const res = await fetch(apiUrl);
  if (!res.ok) throw new Error(`Moxfield HTTP ${res.status}`);
  const data = await res.json();
  //console.log(data);

  const cards = [];
  const sections = [data.commanders, data.mainboard, data.sideboard];
  for (const section of sections) {
    for (const entry of Object.values(section || {})) {
      const card = entry.card || {};
      cards.push({
        quantity: entry.quantity,
        name: card.name,
        scryfall_id: card.scryfall_id,
      });
    }
  }

  return {
    deckName: data.name,
    uploader: data.authors?.[0]?.displayName || "unknown",
    cards,
  };
}

async function fetchFromArchidekt(pathname) {
  console.log("讀取Archidekt");
  const match = pathname.match(/^\/decks\/(\d+)(?:\/|$)/);
  if (!match) {
    throw new Error("無法識別 Archidekt 牌組 ID");
  }

  const deckId = match[1];
  const apiUrl = `https://archidekt.com/api/decks/${deckId}/`;

  const res = await fetch(apiUrl);
  if (!res.ok) throw new Error(`Archidekt HTTP ${res.status}`);
  const data = await res.json();
  //console.log(data);
  const cards = [];
  for (const cardObj of data.cards) {
    const card = cardObj.card || {};
    const name = card.oracleCard?.name || "Unknown";
    cards.push({
      quantity: cardObj.quantity,
      name: name,
      scryfall_id: card.uid,
    });
  }

  return {
    deckName: data.name,
    uploader: data.owner?.username || "unknown",
    cards,
  };
}

var pingIntervalId;

function startPingBackgroundWhileZipping() {
  console.log("startPingBackgroundWhileZipping");
  if (pingIntervalId)
    {
      console.log("pingIntervalId is not null");
      return; // 避免重複啟動
    } 

  pingIntervalId = setInterval(() => {
    chrome.runtime.sendMessage({ action: "keep_alive" });
    console.log("ping background to keep alive");
  }, 5000); // 每 5 秒 ping 一次
}

function stopPingBackground() {
  if (pingIntervalId) {
    clearInterval(pingIntervalId);
    pingIntervalId = null;
  }
}
