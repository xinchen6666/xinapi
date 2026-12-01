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
import type { ColumnDef } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableBulkActions } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { AccountCredentialExportDialog } from '@/features/account-authorization/components/account-credential-export-dialog'
import { EgressModeLabel } from '@/features/account-authorization/components/egress-mode-label'
import { accountSupportsCredentialExport } from '@/features/account-authorization/lib/capabilities'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { AccountDetailsDialog } from './account-details-dialog'
import { getAccounts } from './api'
import type { AccountOAuthTarget } from './oauth-types'
import { ReadOnlyList } from './read-only-list'
import type { Account } from './types'

const STATUS_LABELS: Record<string, string> = {
  normal: 'Normal',
  quota_paused: 'Quota paused',
  quota_exhausted: 'Quota exhausted',
  rate_limited: 'Rate limited',
  disabled: 'Disabled',
  error: 'Error',
}

type Props = {
  userId: number
  sessionId: string
  onAccessDenied: () => void
  onReauthorize: (target: AccountOAuthTarget) => void
}

export function AccountTable(props: Props) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const canAuthorize = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
    ADMIN_PERMISSION_ACTIONS.AUTHORIZE
  )
  const [details, setDetails] = useState<Account | null>(null)
  const [exporting, setExporting] = useState<Account[] | null>(null)
  const columns: ColumnDef<Account>[] = [
    {
      accessorKey: 'name',
      header: t('Name'),
      size: 200,
      meta: { mobileTitle: true },
    },
    { accessorKey: 'provider', header: t('Provider') },
    {
      accessorKey: 'status',
      header: t('Status'),
      cell: ({ row }) => t(STATUS_LABELS[row.original.status] ?? 'Unknown'),
    },
    {
      accessorKey: 'enabled',
      header: t('Enabled'),
      cell: ({ row }) => (row.original.enabled ? t('Yes') : t('No')),
    },
    {
      accessorKey: 'planType',
      header: t('Plan'),
      cell: ({ row }) => row.original.planType ?? '—',
    },
    {
      accessorKey: 'egressMode',
      header: t('Account egress'),
      cell: ({ row }) => <EgressModeLabel mode={row.original.egressMode} />,
    },
    {
      accessorKey: 'hasLoginCredentials',
      header: t('Automatic relogin credentials'),
      cell: ({ row }) => {
        if (row.original.hasLoginCredentials == null) return '—'
        return row.original.hasLoginCredentials
          ? t('Configured')
          : t('Pending configuration')
      },
    },
    {
      accessorKey: 'outboundProxyId',
      header: t('Egress ID'),
      cell: ({ row }) => (
        <span className='break-all'>{row.original.outboundProxyId ?? '—'}</span>
      ),
    },
    {
      id: 'details',
      header: t('Actions'),
      cell: ({ row }) => (
        <div className='flex flex-wrap gap-2'>
          <Button
            variant='outline'
            size='sm'
            onClick={() => setDetails(row.original)}
          >
            {t('Open account details')}
          </Button>
          {canAuthorize && accountSupportsCredentialExport(row.original) && (
            <Button
              variant='outline'
              size='sm'
              onClick={() => setExporting([row.original])}
            >
              {t('Export credentials')}
            </Button>
          )}
        </div>
      ),
    },
  ]
  if (canAuthorize) {
    columns.unshift({
      id: 'select',
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={table.getIsSomePageRowsSelected()}
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label={t('Select all')}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          disabled={!row.getCanSelect()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label={t('Select row')}
        />
      ),
      enableSorting: false,
      enableHiding: false,
      size: 40,
    })
  }
  return (
    <>
      <ReadOnlyList
        kind='accounts'
        userId={props.userId}
        sessionId={props.sessionId}
        columns={columns}
        load={getAccounts}
        onAccessDenied={props.onAccessDenied}
        enableRowSelection={
          canAuthorize &&
          ((row) => accountSupportsCredentialExport(row.original))
        }
        renderBulkActions={
          canAuthorize
            ? (table) => (
                <DataTableBulkActions
                  table={table}
                  entityName={t('Upstream accounts')}
                >
                  <Button
                    size='sm'
                    onClick={() =>
                      setExporting(
                        table
                          .getFilteredSelectedRowModel()
                          .rows.map((row) => row.original)
                      )
                    }
                  >
                    {t('Export selected credentials')}
                  </Button>
                </DataTableBulkActions>
              )
            : undefined
        }
      />
      {details && (
        <AccountDetailsDialog
          key={details.id}
          account={details}
          onClose={() => setDetails(null)}
          onReauthorize={(target) => {
            setDetails(null)
            props.onReauthorize(target)
          }}
        />
      )}
      {exporting && canAuthorize && (
        <AccountCredentialExportDialog
          accounts={exporting}
          sessionId={props.sessionId}
          onClose={() => setExporting(null)}
        />
      )}
    </>
  )
}
