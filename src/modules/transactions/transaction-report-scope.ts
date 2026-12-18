import { sql,type SQL } from 'drizzle-orm';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { scopeFor } from '../../common/auth/scope.js';
/** Scope the actual visit, not just the set of transactions that the user can see. */
export function reportVisitScope(actor:StaffPrincipal,permission:string,visitId:SQL,departmentId:SQL):SQL{
  switch(scopeFor(actor,permission)){
    case 'ALL':return sql`true`;
    case 'DEPARTMENT':return actor.departmentId?sql`${departmentId}=${actor.departmentId}::uuid`:sql`false`;
    case 'DIRECTORATE':return actor.directorateId?sql`exists(select 1 from departments scoped_department where scoped_department.id=${departmentId} and scoped_department.directorate_id=${actor.directorateId}::uuid)`:sql`false`;
    case 'OWN':return sql`exists(select 1 from assignments scoped_assignment where scoped_assignment.visit_id=${visitId} and scoped_assignment.user_id=${actor.id}::uuid)`;
  }
}
