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
import { RefreshIcon, SearchIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import type {
  ColumnDef,
  PaginationState,
  Table,
  TableOptions,
} from '@tanstack/react-table'
import { isAxiosError } from 'axios'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { useMediaQuery } from '@/hooks'

import { AccountStatusFilter } from './account-status'
import type { AccountSummary, ListPage } from './types'

const EMPTY_ITEMS: never[] = []
type ReadOnlyListProps<T extends { id: string }> = {
  kind: 'accounts' | 'proxies'
  userId: number
  sessionId: string
  columns: ColumnDef<T, unknown>[]
  load: (
    page: number,
    pageSize: number,
    signal: AbortSignal,
    status?: string
  ) => Promise<ListPage<T> & { summary?: AccountSummary }>
  onAccessDenied: () => void
  enableRowSelection?: TableOptions<T>['enableRowSelection']
  renderBulkActions?: (table: Table<T>) => ReactNode
}

export function ReadOnlyList<T extends { id: string }>(
  props: ReadOnlyListProps<T>
) {
  const { t } = useTranslation()
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const compact = useMediaQuery('(max-width: 640px)')
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })
  const query = useQuery({
    queryKey: [
      'account-egress',
      props.userId,
      props.kind,
      props.sessionId,
      pagination,
      status,
    ],
    queryFn: ({ signal }) =>
      props.load(pagination.pageIndex + 1, pagination.pageSize, signal, status),
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const accessDenied =
    isAxiosError(query.error) && query.error.response?.status === 403
  const onAccessDenied = props.onAccessDenied
  useEffect(() => {
    if (accessDenied) onAccessDenied()
  }, [accessDenied, onAccessDenied])
  const { table } = useDataTable({
    columns: props.columns,
    data: query.isError ? EMPTY_ITEMS : (query.data?.items ?? EMPTY_ITEMS),
    totalCount: query.isError ? 0 : (query.data?.page.total ?? 0),
    pageCount: query.isError ? 0 : (query.data?.page.totalPages ?? 0),
    getRowId: (item) => item.id,
    pagination,
    onPaginationChange: (updater) => {
      if (query.isFetching || query.isError) return
      table.resetRowSelection()
      setSearch('')
      setPagination((current) => {
        const next = typeof updater === 'function' ? updater(current) : updater
        return {
          ...next,
          pageIndex: current.pageSize === next.pageSize ? next.pageIndex : 0,
        }
      })
    },
    manualPagination: true,
    autoResetPageIndex: false,
    columnFilters: [],
    globalFilter: search.trim(),
    globalFilterFn: (row, column, value: string) =>
      column === 'name' &&
      String(row.getValue(column)).toLowerCase().includes(value.toLowerCase()),
    onGlobalFilterChange: setSearch,
    enableSorting: false,
    enableRowSelection: props.enableRowSelection ?? false,
  })
  const resetFilters = () => {
    table.resetRowSelection()
    setSearch('')
    if (status) {
      setStatus('')
      setPagination((current) => ({ ...current, pageIndex: 0 }))
    }
  }
  if (query.isError) {
    return (
      <ErrorState
        title={t('Account and egress service is unavailable')}
        onRetry={() => void query.refetch()}
        action={
          status ? (
            <Button variant='ghost' size='sm' onClick={resetFilters}>
              {t('Reset')}
            </Button>
          ) : undefined
        }
      />
    )
  }
  return (
    <DataTablePage
      table={table}
      columns={props.columns}
      isLoading={query.isPending}
      isFetching={query.isFetching}
      compactPagination={compact}
      emptyTitle={
        search.trim() || status ? t('No results found.') : t('No records')
      }
      emptyDescription={
        search.trim()
          ? t('Try another name or change pages.')
          : t('No data available')
      }
      toolbarProps={{
        className: 'shrink-0',
        customSearch: (
          <>
            {props.kind === 'accounts' && (
              <div className='w-full min-w-0'>
                <AccountStatusFilter
                  value={status}
                  summary={query.data?.summary}
                  onChange={(next) => {
                    table.resetRowSelection()
                    setSearch('')
                    setStatus(next)
                    setPagination((current) => ({ ...current, pageIndex: 0 }))
                  }}
                />
              </div>
            )}
            <InputGroup className='min-w-36 flex-1 sm:max-w-xs'>
              <InputGroupInput
                type='search'
                placeholder={t('Find a name on this page')}
                aria-label={t('Find a name on this page')}
                value={search}
                onChange={(event) => {
                  table.resetRowSelection()
                  setSearch(event.target.value)
                }}
              />
              <InputGroupAddon>
                <HugeiconsIcon icon={SearchIcon} aria-hidden='true' />
              </InputGroupAddon>
            </InputGroup>
          </>
        ),
        hideViewOptions: true,
        hasAdditionalFilters: !!status,
        onReset: resetFilters,
        preActions: (
          <Button
            variant='outline'
            size='icon'
            aria-label={t('Refresh')}
            title={t('Refresh')}
            disabled={query.isFetching}
            onClick={() => {
              table.resetRowSelection()
              void query.refetch()
            }}
          >
            <HugeiconsIcon
              icon={RefreshIcon}
              aria-hidden='true'
              className={query.isFetching ? 'animate-spin' : ''}
            />
          </Button>
        ),
      }}
      bulkActions={props.renderBulkActions?.(table)}
      showMobileBulkActions={!!props.renderBulkActions}
      mobileProps={{ enableRowSelection: !!props.enableRowSelection }}
      applyHeaderSize
    />
  )
}
