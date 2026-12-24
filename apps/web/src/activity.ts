import { ROLE_LABELS, type Role } from '@hankra/shared';

const ACTIONS: Record<string, string> = {
  'announcement.sent': 'sent an announcement', 'announcement.changed': 'changed an announcement', 'announcement.withdrawn': 'took back an announcement',
  'voucher.requested': 'asked for a payment', 'voucher.changed': 'changed a payment voucher', 'voucher.approved': 'approved a payment voucher', 'voucher.declined': 'declined a payment voucher', 'voucher.paid': 'recorded that a voucher was paid', 'voucher.cancelled': 'cancelled a payment voucher',
  'spending.kind_saved': 'changed the kinds of spending', 'spending.downloaded': 'printed or downloaded money spent',
  'stock.item_saved': 'added or changed a stock item', 'stock.moved': 'recorded stock coming in or going out', 'stock.supplier_saved': 'added or changed a supplier',
  'order.requested': 'asked for a purchase order', 'order.approved': 'approved a purchase order', 'order.declined': 'declined a purchase order', 'order.received': 'took in goods', 'order.cancelled': 'cancelled a purchase order',
  'results.curricula_set': 'changed which grading rules a subject follows', 'results.class_report_made': 'printed or downloaded a class report',
  'transport.vehicle_added': 'added a bus', 'transport.vehicle_updated': 'changed a bus', 'transport.route_added': 'added a bus route', 'transport.route_changed': 'changed a bus route', 'transport.rider_set': 'gave a student a seat on the bus', 'transport.rider_removed': 'took a student off the bus',
  'transport.trip_started': 'started a bus trip', 'transport.trip_closed': 'finished a bus trip and checked the bus', 'transport.ride_corrected': 'corrected a tap in Driver mode', 'transport.delayed': 'said a bus is late', 'transport.problem': 'reported a problem on a bus', 'transport.day_off': 'changed whether a student rides that day',
  'request.sent': 'sent the school a request', 'request.withdrawn': 'took back a request', 'request.approved': 'approved a request', 'request.declined': 'declined a request', 'results.transcript_made': 'made a transcript',
  'attendance.register_sent': 'sent a register', 'attendance.register_changed': 'changed a register', 'attendance.rules_updated': 'changed the attendance rules', 'attendance.holiday_added': 'added a holiday', 'attendance.holiday_removed': 'removed a holiday',
  'attendance.absence_told': 'told the school about an absence', 'attendance.absence_removed': 'took back an absence note', 'staff.day_updated': 'changed a staff member’s times', 'staff.clock_screen_made': 'made a new link for the gate screen', 'staff.clock_screen_closed': 'switched the gate screen off',
  'results.grading_updated': 'changed the grading rules', 'results.marks_saved': 'saved report marks', 'results.handed_in': 'handed in a subject’s marks', 'results.sent_back': 'opened a subject’s marks again', 'results.class_sent': 'sent class reports for approval',
  'results.class_sent_back': 'sent class reports back', 'results.published': 'published report cards', 'results.withdrawn': 'took report cards back',
  'timetable.periods_changed': 'changed the school day', 'timetable.saved': 'changed a class timetable', 'timetable.exam_added': 'added an exam', 'timetable.exam_changed': 'changed an exam', 'timetable.exam_removed': 'removed an exam', 'timetable.exams_shown': 'showed or hid the exam timetable',
  'auth.signed_out_others': 'signed out their other devices', 'user.profile_updated': 'updated their details', 'user.signed_out': 'ended someone’s session',
  'branding.updated': 'changed the branding', 'branding.image_changed': 'uploaded a brand image', 'branding.image_removed': 'removed a brand image',
  'security.updated': 'changed the sign-in rules', 'platform.school_updated': 'changed this school’s web address or badge',
  'auth.login': 'signed in', 'auth.locked': 'was locked out after too many attempts', 'auth.mfa_enabled': 'turned on two-step sign-in', 'auth.mfa_disabled': 'turned off two-step sign-in',
  'auth.recovery_code_used': 'signed in with a recovery code', 'auth.password_changed': 'changed their password',
  'user.invited': 'invited someone', 'user.invite_resent': 'sent an invitation again', 'user.invite_accepted': 'accepted an invitation', 'user.roles_changed': 'changed roles',
  'user.classes_changed': 'changed a teacher’s classes', 'user.deactivated': 'deactivated someone', 'user.reactivated': 'restored someone’s access', 'user.mfa_reset': 'reset someone’s two-step sign-in',
  'school.updated': 'updated the school profile', 'year.created': 'added an academic year', 'year.updated': 'changed an academic year', 'term.created': 'added a term', 'term.updated': 'changed a term', 'term.made_current': 'changed the current term',
  'class.created': 'added a class', 'class.updated': 'changed a class', 'subject.created': 'added a subject', 'subject.updated': 'changed a subject', 'department.created': 'added a department', 'department.updated': 'changed a department',
  'school.numbering_updated': 'changed how admission numbers are made',
  'student.updated': 'changed a student’s details', 'student.class_changed': 'moved a student to another class', 'student.left': 'recorded that a student left', 'student.returned': 'brought a student back',
  'student.contact_added': 'added a contact', 'student.contact_updated': 'changed a contact', 'student.contact_removed': 'removed a contact',
  'student.medical_viewed': 'looked at medical information', 'student.medical_changed': 'changed medical information', 'student.photo_changed': 'changed a student’s photo', 'student.photo_removed': 'removed a student’s photo',
  'student.moved_up': 'moved the school up a year', 'student.imported': 'imported students from a file', 'student.exported': 'downloaded a student list',
  'person.details_changed': 'changed personal details', 'person.photo_changed': 'changed someone’s photo', 'person.photo_removed': 'removed someone’s photo', 'staff.updated': 'changed a staff record',
  'class.teaching_changed': 'changed who teaches a class', 'learning.published': 'published a lesson or homework', 'learning.changed': 'changed a lesson or homework', 'learning.removed': 'removed a lesson or homework',
  'learning.quiz_taken': 'finished a quiz', 'learning.quiz_reset': 'let a student take a quiz again',
  'student.account_created': 'made a sign-in for a student', 'student.account_password': 'made a new password for a student', 'student.account_on': 'switched on a student’s sign-in', 'student.account_off': 'switched off a student’s sign-in',
  'activity.created': 'added an activity or request', 'activity.changed': 'changed an activity or request', 'activity.closed': 'closed an activity or request', 'activity.reopened': 'opened an activity or request again', 'activity.removed': 'removed an activity or request',
  'activity.answered': 'answered the school about an activity', 'activity.asked': 'asked to join an activity',
  'document.added': 'added a document', 'document.changed': 'changed a document’s details', 'document.removed': 'removed a document', 'document.opened': 'opened a document',
  'learning.marked': 'marked homework', 'learning.handed_in': 'handed in homework',
  'student.created': 'registered a student', 'fees.charged': 'added a charge to a student’s account', 'fees.paid': 'recorded a payment', 'fees.cancelled': 'cancelled a charge or payment',
  'fees.class_set': 'set a class’s fees', 'fees.class_copied': 'copied class fees', 'fees.due_updated': 'changed the day fees are due', 'fees.billed': 'sent bills', 'fees.taken_back': 'took back a class’s bill', 'fees.charged_many': 'added a charge to several students',
  'fees.discount_added': 'added a discount', 'fees.discount_updated': 'changed a discount', 'fees.discount_given': 'gave a student a discount', 'fees.discount_ended': 'took a student off a discount', 'fees.settings_updated': 'changed the fee settings',
  'fees.reminders_updated': 'changed the fee reminders', 'fees.reminded': 'reminded families about fees', 'fees.sent': 'emailed a receipt or statement', 'fees.list_downloaded': 'printed or downloaded a fee list', 'student.parent_linked': 'linked a parent', 'student.parent_unlinked': 'unlinked a parent',
};
const show = (v: unknown): string => v === null || v === '' ? 'empty' : v === true ? 'yes' : v === false ? 'no' : Array.isArray(v) ? v.map(show).join(', ') || 'none' : String(ROLE_LABELS[v as Role] ?? v);
/** Changes are stored as [before, after]. Plain lists, such as roles on an invitation, are not pairs. */
export const line = (action: string, k: string, v: unknown) =>
  Array.isArray(v) && v.length === 2 && /updated|roles_changed/.test(action) ? `${k}: ${show(v[0])} → ${show(v[1])}` : `${k}: ${show(v)}`;

export const actionText = (action: string) => ACTIONS[action] ?? action;
