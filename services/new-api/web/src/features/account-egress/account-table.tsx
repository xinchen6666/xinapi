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
import { Download01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ColumnDef } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableBulkActions, TruncatedCell } from '@/components/data-table'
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
import { AccountStatusBadge } from './account-status'
import { getAccounts } from './api'
import type { AccountOAuthTarget } from './oauth-types'
import { ReadOnlyList } from './read-only-list'
import type { Account } from './types'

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
      size: 220,
      meta: { mobileTitle: true },
      enableHiding: false,
      cell: ({ row }) => (
        <div className='flex min-w-0 flex-col items-start gap-0.5'>
          <Button
            variant='link'
            size='sm'
            className='h-auto max-w-full px-0 text-start break-all whitespace-normal'
            onClick={() => setDetails(row.original)}
          >
            {row.original.name}
          </Button>
          <span data-table-text='secondary' className='text-muted-foreground'>
            {row.original.provider}
          </span>
        </div>
      ),
    },
    {
      accessorKey: 'status',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row }) => (
        <AccountStatusBadge
          status={row.original.status}
          enabled={row.original.enabled}
        />
      ),
    },
    {
      accessorKey: 'planType',
      header: t('Plan'),
      cell: ({ row }) => row.original.planType ?? '—',
    },
    {
      accessorKey: 'egressMode',
      header: t('Account egress'),
      size: 180,
      cell: ({ row }) => (
        <div className='flex min-w-0 flex-col gap-0.5'>
          <span className='whitespace-normal'>
            <EgressModeLabel mode={row.original.egressMode} />
          </span>
          {row.original.outboundProxyId && (
            <TruncatedCell
              className='text-muted-foreground max-w-36 font-mono'
              tooltipContent={row.original.outboundProxyId}
              tabIndex={0}
            >
              <span data-table-text='secondary'>
                {row.original.outboundProxyId}
              </span>
            </TruncatedCell>
          )}
        </div>
      ),
    },
    {
      accessorKey: 'hasLoginCredentials',
      header: t('Automatic relogin credentials'),
      size: 185,
      cell: ({ row }) => {
        if (row.original.hasLoginCredentials == null) return '—'
        return row.original.hasLoginCredentials
          ? t('Configured')
          : t('Pending configuration')
      },
    },
    {
      id: 'actions',
      meta: { pinned: 'right' },
      header: t('Actions'),
      cell: ({ row }) => (
        <div className='flex items-center justify-end gap-1.5'>
          <Button
            variant='outline'
            size='sm'
            aria-label={`${t('Open account details')} · ${row.original.name}`}
            onClick={() => setDetails(row.original)}
          >
            {t('Details')}
          </Button>
          {canAuthorize && accountSupportsCredentialExport(row.original) && (
            <Button
              variant='ghost'
              size='icon-sm'
              title={t('Export credentials')}
              aria-label={`${t('Export credentials')} · ${row.original.name}`}
              onClick={() => setExporting([row.original])}
            >
              <HugeiconsIcon icon={Download01Icon} aria-hidden='true' />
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
          disabled={!table.getRowModel().rows.some((row) => row.getCanSelect())}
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
          aria-label={t('Select {{name}}', { name: row.original.name })}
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
