// 新功能要等主任發布新版資料庫規則才能寫入。規則裡列出已支援的功能代號，讀得到就代表已發布；
// 還沒發布時讀取會被拒絕，畫面就先不顯示那些按鈕，原有功能照常使用。
import { doc, getDocFromServer } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
const ready = new Set();
export async function ruleReady(db, key) {
  if (ready.has(key)) return true;
  try { await getDocFromServer(doc(db, 'ruleFeatures', key)); ready.add(key); return true; } catch { return false; }
}
