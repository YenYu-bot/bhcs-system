const MAX_PROOF = 250000;
const MAX_INPUT = 20*1024*1024;
export function validProof(image) {
  return typeof image === 'string' && image.length <= MAX_PROOF && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(image);
}
export async function prepareFollowupPhoto(file, subject='作業') {
  if (!file || file.size===0 || file.size>MAX_INPUT) throw Error('請選擇 20 MB 以內的'+subject+'照片。');
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) throw Error('請使用 JPG、PNG 或 WebP '+subject+'照片。');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw Error('讀不到照片。請改用 JPG 或 PNG 重拍、上傳。'); }
  try {
    if (!bitmap.width || !bitmap.height) throw Error('讀不到照片。請重新拍攝。');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d',{alpha:false});
    if (!ctx) throw Error('這台裝置無法處理照片，請換一台裝置再試。');
    // 重新畫成 JPEG：不保留原始相機資訊、GPS 或原始檔名。
    for (const [max,quality] of [[1600,.82],[1400,.76],[1200,.69],[1024,.63]]) {
      const ratio = Math.min(1,max/Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width*ratio));
      canvas.height = Math.max(1,Math.round(bitmap.height*ratio));
      ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL('image/jpeg',quality);
      if (validProof(data)) return data;
    }
    throw Error('照片壓縮後仍太大。請只拍'+subject+'內容，再試一次。');
  } finally { bitmap.close(); }
}
