import type { personSchema, staffSchema } from './schemas.js';
import type { z } from 'zod';
import type { Role } from './permissions.js';

export type StaffInput = z.output<typeof staffSchema>;
export type PersonInput = z.output<typeof personSchema>;
type Group = { title: string; roles: readonly Role[] | 'all'; fields: { key: Exclude<keyof StaffInput, 'departmentId'>; label: string; type?: 'date' | 'long'; hint?: string }[] };

/** Everyone who works here has the first group. The rest appear only for the roles that need them. */
export const STAFF_GROUPS: readonly Group[] = [
  { title: 'Employment', roles: 'all', fields: [
    { key: 'jobTitle', label: 'Job title' }, { key: 'staffNo', label: 'Staff number' }, { key: 'startedOn', label: 'Started on', type: 'date' },
    { key: 'policeCheckOn', label: 'Police check done on', type: 'date' }, { key: 'firstAidExpiresOn', label: 'First-aid training valid until', type: 'date' },
  ] },
  { title: 'Teaching', roles: ['TEACHER', 'HEADTEACHER'], fields: [
    { key: 'ntcNumber', label: 'NTC licence number' }, { key: 'ntcExpiresOn', label: 'NTC licence valid until', type: 'date' }, { key: 'qualifications', label: 'Qualifications', type: 'long' },
  ] },
  { title: 'Driving', roles: ['DRIVER', 'TRANSPORT_OFFICER'], fields: [
    { key: 'licenceNumber', label: 'Driver’s licence number' }, { key: 'licenceClass', label: 'Licence class' }, { key: 'licenceExpiresOn', label: 'Driver’s licence valid until', type: 'date' },
  ] },
  { title: 'Food', roles: ['CATERER'], fields: [{ key: 'foodCertExpiresOn', label: 'Food handler’s certificate valid until', type: 'date' }] },
];
export const staffGroupsFor = (roles: readonly Role[]) => STAFF_GROUPS.filter((g) => g.roles === 'all' || g.roles.some((r) => roles.includes(r)));
/** Dates the school must act on before they pass, with the name to show. */
export const EXPIRING = { ntcExpiresOn: 'NTC licence', licenceExpiresOn: 'Driver’s licence', firstAidExpiresOn: 'First-aid training', foodCertExpiresOn: 'Food handler’s certificate' } as const;
export const isStaff = (roles: readonly Role[]) => roles.some((r) => r !== 'PARENT' && r !== 'STUDENT');
