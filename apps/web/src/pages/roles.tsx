import { MFA_ROLES, PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, ROLES, type Permission, type Role } from '@hankra/shared';
import { Check, Minus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Card, linkStyle, Section, Select } from '../ui';

const all = Object.keys(PERMISSIONS) as Permission[];
const groups = [...new Set(all.map((p) => PERMISSIONS[p].group))].map((g) => [g, all.filter((p) => PERMISSIONS[p].group === g)] as const);

export function Roles() {
  const [role, setRole] = useState<Role>('ADMINISTRATOR'), [other, setOther] = useState<Role | ''>('');
  const has = (r: Role, p: Permission) => ROLE_PERMISSIONS[r].includes(p);
  const mine = groups.map(([g, list]) => [g, list.filter((p) => has(role, p) || (other && has(other, p)))] as const).filter(([, list]) => list.length);
  const mark = (yes: boolean) => yes ? <Check className="mx-auto size-5 text-brand-ink" aria-label="Yes" /> : <Minus className="mx-auto size-4 text-line" aria-label="No" />;
  return (
    <Section title="Roles" intro={<>What each role can do. This is a proposal until the school approves it in writing. You give people their roles under <Link to="/people" className={linkStyle}>People</Link>.</>}>
      <div className="grid gap-4 sm:max-w-2xl sm:grid-cols-2">
        <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>
        <Select label="Compare with" value={other} onChange={(e) => setOther(e.target.value as Role | '')}><option value="">Nobody</option>{ROLES.filter((r) => r !== role).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>
      </div>
      <Card flush title={ROLE_LABELS[role]} action={MFA_ROLES.includes(role) && <Badge tone="gold">Must use two-step sign-in</Badge>}>
        <table className="w-full text-[15px]">
          <thead className={other ? '' : 'sr-only'}><tr className="border-b border-line text-sm"><th scope="col" className="px-4 py-2.5 text-left font-semibold sm:px-5">Can do</th><th scope="col" className="w-24 px-2 sm:w-36">{ROLE_LABELS[role]}</th>{other && <th scope="col" className="w-24 px-2 sm:w-36">{ROLE_LABELS[other]}</th>}</tr></thead>
          {mine.map(([group, list]) => <tbody key={group}>
            <tr><th scope="colgroup" colSpan={other ? 3 : 2} className="bg-page px-4 py-2 text-left text-sm font-semibold text-soft sm:px-5">{group}</th></tr>
            {list.map((p) => <tr key={p} className="border-b border-line last:border-0"><th scope="row" className="px-4 py-2.5 text-left font-normal sm:px-5">{PERMISSIONS[p].label} {!PERMISSIONS[p].live && <Badge>Comes later</Badge>}</th><td className="w-14 px-2 text-center">{mark(has(role, p))}</td>{other && <td className="px-2 text-center">{mark(has(other, p))}</td>}</tr>)}
          </tbody>)}
        </table>
      </Card>
    </Section>
  );
}
