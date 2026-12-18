import { eq, or, sql, type SQL } from 'drizzle-orm';
import { assignments, departmentVisits, departments, transactions } from '../../database/schema/index.js';
import type { StaffPrincipal } from './principal.js';
import { ForbiddenException } from '@nestjs/common';
const deny = sql`false`;
export function scopeFor(staff: StaffPrincipal, permission: string) {
  const grant = staff.permissions.find(g=>g.code===permission);
  if (!grant) throw new ForbiddenException();
  return grant.scope;
}
// History-aware read scope. NEVER use this to authorize a state-changing command.
export function transactionReadScope(staff: StaffPrincipal, permission = 'transaction.view'): SQL {
  switch(scopeFor(staff,permission)) {
    case 'ALL': return sql`true`;
    case 'OWN': return or(eq(transactions.currentUserId,staff.id),eq(transactions.createdBy,staff.id),sql`exists (select 1 from ${assignments} where ${assignments.transactionId} = ${transactions.id} and ${assignments.userId} = ${staff.id})`)!;
    case 'DEPARTMENT': return staff.departmentId ? or(eq(transactions.currentDepartmentId,staff.departmentId),sql`exists (select 1 from ${departmentVisits} where ${departmentVisits.transactionId} = ${transactions.id} and ${departmentVisits.departmentId} = ${staff.departmentId})`)! : deny;
    case 'DIRECTORATE': return staff.directorateId ? sql`exists (select 1 from ${departmentVisits} join ${departments} on ${departments.id} = ${departmentVisits.departmentId} where ${departmentVisits.transactionId} = ${transactions.id} and ${departments.directorateId} = ${staff.directorateId})` : deny;
  }
}
// Current-holder restriction only; P05 additionally enforces action-specific state, role, locks, and target.
export function transactionCurrentScope(staff: StaffPrincipal, permission: string): SQL {
  switch(scopeFor(staff,permission)) {
    case 'ALL': return sql`true`;
    case 'OWN': return eq(transactions.currentUserId,staff.id);
    case 'DEPARTMENT': return staff.departmentId ? eq(transactions.currentDepartmentId,staff.departmentId) : deny;
    case 'DIRECTORATE': return staff.directorateId ? sql`exists (select 1 from ${departments} where ${departments.id} = ${transactions.currentDepartmentId} and ${departments.directorateId} = ${staff.directorateId})` : deny;
  }
}
export function canViewCitizenPrivate(staff: StaffPrincipal): boolean {
  return staff.permissions.some(g=>g.code==='citizen.view_full' && g.scope==='ALL');
}
