// Firestore may retry this callback. Keep every ID and the approved roster fixed
// across retries, and never archive a class on stale or missing information.
export async function stageClassPromotion(tx, plan) {
  const { sourceRef, destinationRef, teacherRef, source, teacher, students, name, now, active,
    today = new Date(now + 8 * 3600000).toISOString().slice(0, 10) } = plan;
  const [oldSnap, newSnap, teacherSnap] = await Promise.all([
    tx.get(sourceRef), tx.get(destinationRef), tx.get(teacherRef)
  ]);
  const old = oldSnap.data(), nextTeacher = teacherSnap.data();
  if (!active()) throw Error('PROMOTE_SESSION');
  if (!oldSnap.exists() || old.archived || newSnap.exists() ||
      old.name !== source.name || old.teacherId !== source.teacherId ||
      JSON.stringify(old.students || []) !== JSON.stringify(source.students) ||
      JSON.stringify(old.createdAt ?? null) !== JSON.stringify(source.createdAt ?? null)) {
    throw Error('PROMOTE_STALE');
  }
  if (!teacherSnap.exists() || nextTeacher.userId !== teacher.userId || nextTeacher.name !== teacher.name) {
    throw Error('PROMOTE_TEACHER');
  }
  tx.update(sourceRef, {archived:true, archivedAt:now, archivedNote:'升班至 ' + name});
  tx.set(destinationRef, {
    teacherId: teacher.userId, teacherName: teacher.name || teacher.userId,
    name, students, teacherStarts:[{teacherId:teacher.userId, date:today, count:students.length}], createdAt:now, promotedFrom:sourceRef.id, promotedFromName:old.name
  });
}
