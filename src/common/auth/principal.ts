import type { Request } from 'express';
export type PermissionScope = 'OWN' | 'DEPARTMENT' | 'DIRECTORATE' | 'ALL';
export type Grant = { code: string; scope: PermissionScope };
export type StaffPrincipal = { id: string; name: string; username: string; roleCode: string; departmentId: string | null; directorateId: string | null; permissions: Grant[] };
export type StaffSession = StaffPrincipal & { expiresAt: string; absoluteExpiresAt: string };
export type StaffRequest = Request & { staff?: StaffSession };
