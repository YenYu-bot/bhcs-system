const MAX_PROOF = 250000;
const MAX_INPUT = 20*1024*1024;
export function validProof(image) {
  return typeof image === 'string' && image.length <= MAX_PROOF && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(image);
}
// Some mobile browsers can display a picked photo in an <img> but can't
// decode it through createImageBitmap. Fall back without uploading originals.
async function decodePhoto(file) {
  if(typeof globalThis.createImageBitmap==='function'){
    try{
      const bitmap=await globalThis.createImageBitmap(file);
      return {source:bitmap,width:bitmap.width,height:bitmap.height,cleanup:()=>bitmap.close()};
    }catch{} // Try the browser's regular image decoder before asking for JPG.
  }
  const url=URL.createObjectURL(file);
  try {
    const img=await new Promise((resolve,reject)=>{
      const node=new Image();
      node.onload=()=>resolve(node);node.onerror=reject;node.src=url;
    });
    return {source:img,width:img.naturalWidth,height:img.naturalHeight,cleanup:()=>URL.revokeObjectURL(url)};
  } catch(e) {URL.revokeObjectURL(url);throw e;}
}
const STEPS = [[1600,.82],[1400,.76],[1200,.69],[1024,.63]];
// limit：需要存很多張的地方可以指定更小的上限和縮圖步驟
export async function prepareFollowupPhoto(file, subject='作業', {max:limit=MAX_PROOF,steps=STEPS,smoothing='low'}={}) {
  if (!file || file.size===0 || file.size>MAX_INPUT) throw Error('請選擇 20 MB 以內的'+subject+'照片。');
  const photoType=/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type);
  const generic=!file.type||file.type.toLowerCase()==='application/octet-stream';
  if (!photoType && !(generic&&/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name))) throw Error('請使用 JPG、PNG 或 WebP '+subject+'照片。');
  let photo;
  try { photo = await decodePhoto(file); }
  catch { throw Error('讀不到照片。請改用 JPG 或 PNG 重拍、上傳。'); }
  try {
    if (!photo.width || !photo.height) throw Error('讀不到照片。請重新拍攝。');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d',{alpha:false});
    if (!ctx) throw Error('這台裝置無法處理照片，請換一台裝置再試。');
    // 重新畫成 JPEG：不保留原始相機資訊、GPS 或原始檔名。
    for (const [max,quality] of steps) {
      const ratio = Math.min(1,max/Math.max(photo.width,photo.height));
      canvas.width = Math.max(1,Math.round(photo.width*ratio));
      canvas.height = Math.max(1,Math.round(photo.height*ratio));
      ctx.imageSmoothingQuality=smoothing;
      ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(photo.source,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL('image/jpeg',quality);
      if (data.length<=limit && validProof(data)) return data;
    }
    throw Error('照片壓縮後仍太大。請只拍'+subject+'內容，再試一次。');
  } finally { photo.cleanup(); }
}
