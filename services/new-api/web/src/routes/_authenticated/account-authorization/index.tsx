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

import { AccountAuthorization } from '@/features/account-authorization'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/account-authorization/')({
  validateSearch: z.object({
    account_id: z.string().min(1).max(128).optional().catch(undefined),
  }),
  beforeLoad: () => {
    const user = useAuthStore.getState().auth.user
    if (
      !user ||
      user.role < ROLE.ADMIN ||
      !hasPermission(
        user,
        ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
        ADMIN_PERMISSION_ACTIONS.READ
      ) ||
      !hasPermission(
        user,
        ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
        ADMIN_PERMISSION_ACTIONS.AUTHORIZE
      )
    ) {
      throw redirect({ to: '/403' })
    }
  },
  component: AccountAuthorizationRoute,
})

function AccountAuthorizationRoute() {
  const { account_id } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AccountAuthorization
      accountId={account_id}
      onClearTarget={() => void navigate({ search: {}, replace: true })}
    />
  )
}
