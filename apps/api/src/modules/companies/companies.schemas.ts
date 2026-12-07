import { t } from 'elysia'

export const CompanyParams = t.Object({ id: t.String({ format: 'uuid' }) })
const Name = t.String({ minLength: 2, maxLength: 120 })
const Email = t.String({ format: 'email', maxLength: 200 })
const Notes = t.Optional(t.Nullable(t.String({ maxLength: 1000 })))

export const CreateCompanyBody = t.Object({ name: Name, ownerName: Name, ownerEmail: Email, notes: Notes })
export type CreateCompanyInput = typeof CreateCompanyBody.static

export const UpdateCompanyBody = t.Object({ name: t.Optional(Name), notes: Notes })
export type UpdateCompanyInput = typeof UpdateCompanyBody.static

export const DomainBody = t.Object({ domain: t.Nullable(t.String({ maxLength: 250 })) })
export const SuspendBody = t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 300 }))) })
export const DeleteCompanyBody = t.Object({ confirm: t.String({ maxLength: 200 }) })
export const AccessLinkBody = t.Object({ email: Email })
export const SupportBody = t.Object({ reason: t.String({ minLength: 3, maxLength: 300 }) })
