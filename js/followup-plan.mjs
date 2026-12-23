// Date/time are Asia/Taipei wall time, regardless of the teacher's device timezone.
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
export function validFollowupDate(value) {
  if (typeof value !== 'string'||!DATE.test(value)) return false;
  const day=new Date(value+'T00:00:00Z');
  return Number.isFinite(+day)&&day.toISOString().slice(0,10)===value;
}
export function validFollowupPlan(day,time,minDay){
  return validFollowupDate(day)&&day>=minDay&&typeof time==='string'&&TIME.test(time);
}
export const planOf=row=>({actionDate:row?.actionDate||'',actionTime:row?.actionTime||'',parentConfirmed:row?.parentConfirmed===true});
export const sameFollowupTime=(a,b)=>a?.actionDate===b?.actionDate&&a?.actionTime===b?.actionTime;
export function followupStatus(row,kind){
  const p=planOf(row);
  if(!p.actionDate||!p.actionTime)return '待安排'+kind+'時間';
  return p.actionDate+' '+p.actionTime+' · '+(p.parentConfirmed?'已與家長確認':'待家長確認');
}
export function followupCloseBlock(row,kind){
  const p=planOf(row);
  if(!validFollowupPlan(p.actionDate,p.actionTime,''))return '請先登記'+kind+'日期與時間。';
  if(!p.parentConfirmed)return '請先與家長確認，再上傳照片結案。';
  if(Date.now()<Date.parse(p.actionDate+'T'+p.actionTime+':00+08:00'))return '尚未到'+kind+'時間，不能結案。';
  return '';
}
