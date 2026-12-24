import type { Role } from '@hankra/shared';

/** Demo-only credentials. seed.ts refuses to run in production. */
export const DEMO_PASSWORD = 'Hankra-demo-2026';
export const DEMO_MFA_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export const STUDENT_USERNAME = 'student.demo';

export type DemoAccount = { email: string; name: string; label: string; note: string; group: string; code: boolean; highcrest?: Role[]; second?: Role[]; emailCodes?: boolean; platform?: boolean };
const g = { lead: 'Leadership', office: 'Office', class: 'Classroom and families', ops: 'Operations', other: 'Special cases' };
export const DEMO_ACCOUNTS: DemoAccount[] = [
  { email: 'proprietor@demo.test', name: 'Demo Proprietor', label: 'Proprietor', note: 'Everything, including branding and security', group: g.lead, code: true, highcrest: ['PROPRIETOR'] },
  { email: 'head@demo.test', name: 'Demo Headteacher', label: 'Headteacher', note: 'Two classes of report cards to approve, attendance, timetables', group: g.lead, code: true, highcrest: ['HEADTEACHER'] },
  { email: 'safeguarding@demo.test', name: 'Demo Safeguarding Lead', label: 'Safeguarding Lead', note: 'All students', group: g.lead, code: true, highcrest: ['SAFEGUARDING_LEAD'] },
  { email: 'admin@demo.test', name: 'Demo Administrator', label: 'Administrator', note: 'Students and their sign-ins, documents, activities, most user accounts', group: g.office, code: true, highcrest: ['ADMINISTRATOR'] },
  { email: 'accounts@demo.test', name: 'Demo Accounts Officer', label: 'Accounts Officer', note: 'Class fees, payments, reminders and receipts', group: g.office, code: true, highcrest: ['ACCOUNTS_OFFICER'] },
  { email: 'hr@demo.test', name: 'Demo HR Officer', label: 'HR Officer', note: 'Staff attendance, staff records and licences', group: g.office, code: true, highcrest: ['HR_OFFICER'] },
  { email: 'teacher@demo.test', name: 'Demo Teacher', label: 'Teacher', note: 'One register still to send, marks to finish, homework, a chess club', group: g.class, code: false, highcrest: ['TEACHER'] },
  { email: STUDENT_USERNAME, name: '', label: 'Student', note: 'Grade 5, signs in with a username: progress, transcript, timetable, homework', group: g.class, code: false },
  { email: 'parent@demo.test', name: 'Demo Parent', label: 'Parent', note: 'Three children: progress, school bus, requests, report cards, homework', group: g.class, code: false, highcrest: ['PARENT'] },
  { email: 'stores@demo.test', name: 'Demo Storekeeper', label: 'Storekeeper', note: 'Stock, orders and suppliers', group: g.ops, code: false, highcrest: ['STOREKEEPER'] },
  { email: 'transport@demo.test', name: 'Demo Transport Officer', label: 'Transport Officer', note: 'Buses, routes, riders and where each child is', group: g.ops, code: false, highcrest: ['TRANSPORT_OFFICER'] },
  { email: 'driver@demo.test', name: 'Demo Driver', label: 'Driver', note: 'Driver mode: start a trip, mark each child, check the empty bus', group: g.ops, code: false, highcrest: ['DRIVER'] },
  { email: 'timetable@demo.test', name: 'Demo Timetable Officer', label: 'Timetable Officer', note: 'Every timetable, the school day and exams', group: g.ops, code: false, highcrest: ['TIMETABLE_OFFICER'] },
  { email: 'caterer@demo.test', name: 'Demo Caterer', label: 'Caterer', note: 'Own profile; tools arrive with feeding', group: g.ops, code: false, highcrest: ['CATERER'] },
  { email: 'teacher.parent@demo.test', name: 'Demo Teacher-Parent', label: 'Teacher and parent', note: 'Two roles in one school', group: g.other, code: false, highcrest: ['TEACHER', 'PARENT'] },
  { email: 'two.schools@demo.test', name: 'Demo Two Schools', label: 'Person in two schools', note: 'Switch school from the menu', group: g.other, code: false, highcrest: ['TEACHER'], second: ['PARENT'] },
  { email: 'email.codes@demo.test', name: 'Demo Email Codes', label: 'Codes by email', note: 'Code arrives in the test inbox', group: g.other, code: false, emailCodes: true, highcrest: ['ADMINISTRATOR'] },
  { email: 'other@demo.test', name: 'Other School Proprietor', label: 'Proprietor of a second school', note: 'White-label example: its own name and colours', group: g.other, code: true, second: ['PROPRIETOR'] },
  { email: 'platform@demo.test', name: 'Platform Admin', label: 'Platform administrator', note: 'Opens schools, sees no school data', group: g.other, code: true, platform: true },
];
