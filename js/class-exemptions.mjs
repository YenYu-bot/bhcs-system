// Defaults preserve existing policy until a supervisor chooses values for a specific class.
const EXEMPT_CLASS_NAME = /^[\t\n\v\f\r 　]*(巫老師|劉老師|薛老師)[\t\n\v\f\r 　]*$/u;
export const legacyClassExemption = cls => EXEMPT_CLASS_NAME.test(String(cls?.name || ''));
export const classroomDutyExemption = cls => typeof cls?.dutyExempt === 'boolean' ? cls.dutyExempt : legacyClassExemption(cls);
export const classWeeklyQuizExemption = cls => typeof cls?.weeklyQuizExempt === 'boolean' ? cls.weeklyQuizExempt : legacyClassExemption(cls);
export function quizSubjectExemption(cls) {
  const exempt = /國[\t\n\v\f\r 　]*文|社[\t\n\v\f\r 　]*會/u;
  return exempt.test(String(cls?.name || '')) || exempt.test(String(cls?.subject || ''));
}
