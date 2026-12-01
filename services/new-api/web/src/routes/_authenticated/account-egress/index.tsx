/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

import { AccountEgress } from '@/features/account-egress'
import { egressSectionSchema } from '@/features/account-egress/workspace-section'
import {
  ADMIN_PERMISSION_RESOURCES,
  ADMIN_PERMISSION_ACTIONS,
  hasPermission,
} from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/account-egress/')({
  validateSearch: z.object({
    section: egressSectionSchema.optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    const user = useAuthStore.getState().auth.user
    if (
      !user ||
      user.role < ROLE.ADMIN ||
      !hasPermission(
        user,
        ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
        ADMIN_PERMISSION_ACTIONS.READ
      )
    ) {
      throw redirect({ to: '/403' })
    }
    if (search.section === 'oauth') {
      if (
        hasPermission(
          user,
          ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
          ADMIN_PERMISSION_ACTIONS.AUTHORIZE
        )
      ) {
        throw redirect({ to: '/account-authorization', replace: true })
      }
      throw redirect({
        to: '/account-egress',
        search: { section: 'accounts' },
        replace: true,
      })
    }
  },
  component: AccountEgressRoute,
})

function AccountEgressRoute() {
  const { section } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AccountEgress
      section={section ?? 'accounts'}
      onSectionChange={(next) => void navigate({ search: { section: next } })}
    />
  )
}
