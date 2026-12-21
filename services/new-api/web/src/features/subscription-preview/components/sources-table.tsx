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
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useMediaQuery } from '@/hooks'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { SourceNode, SourceSummary } from '../source-types'

type Props = {
  items: SourceSummary[]
  selectedId: string
  onSelect: (source: SourceSummary) => void
}
export function SourcesTable(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const compact = useMediaQuery('(max-width: 640px)')
  const columns = useMemo<ColumnDef<SourceSummary, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('Source name'),
        meta: { mobileTitle: true },
        cell: ({ row }) => (
          <Button
            variant={
              row.original.id === props.selectedId ? 'secondary' : 'link'
            }
            aria-pressed={row.original.id === props.selectedId}
            className='h-auto break-all whitespace-normal'
            onClick={() => props.onSelect(row.original)}
          >
            {row.original.name}
          </Button>
        ),
      },
      {
        accessorKey: 'status',
        header: t('Status'),
        cell: ({ row }) =>
          t(`Source status: ${row.original.status}`, {
            defaultValue: t('Source status: pending'),
          }),
      },
      {
        accessorKey: 'revision',
        header: t('Revision'),
        cell: ({ row }) => formatNumber(row.original.revision, locale),
      },
      {
        accessorKey: 'approved_version',
        header: t('Approved version'),
        cell: ({ row }) => formatNumber(row.original.approved_version, locale),
      },
      {
        accessorKey: 'node_count',
        header: t('Approved nodes'),
        cell: ({ row }) => formatNumber(row.original.node_count, locale),
      },
      {
        accessorKey: 'has_pending_review',
        header: t('Pending review'),
        cell: ({ row }) =>
          row.original.has_pending_review ? t('Yes') : t('—'),
      },
      { accessorKey: 'updated_at', header: t('Updated at') },
    ],
    [t, locale, props]
  )
  const { table } = useDataTable({
    data: props.items,
    columns,
    getRowId: (row) => row.id,
    enableSorting: false,
    enableRowSelection: false,
  })
  return (
    <DataTablePage
      table={table}
      columns={columns}
      fixedHeight={false}
      paginationInFooter={false}
      compactPagination={compact}
      showPagination={table.getPageCount() > 1}
      emptyTitle={t('Create a source to save approved node versions')}
    />
  )
}

function canVerifyNode(node: SourceNode) {
  return node.available && node.supported && !!node.version_id
}

export function ApprovedNodes(props: {
  nodes: SourceNode[]
  onVerify?: (node: SourceNode) => void
}) {
  const { t } = useTranslation()
  const onVerify = props.onVerify
  const compact = useMediaQuery('(max-width: 640px)')
  const [search, setSearch] = useState('')
  const [onlyReady, setOnlyReady] = useState(false)
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return props.nodes.filter(
      (node) =>
        (!onlyReady || canVerifyNode(node)) &&
        (!term ||
          [node.name, node.protocol, node.id].some((field) =>
            field.toLowerCase().includes(term)
          ))
    )
  }, [props.nodes, onlyReady, search])
  const columns = useMemo<ColumnDef<SourceNode, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('Name'),
        meta: { mobileTitle: true },
        cell: ({ row }) => (
          <span className='break-all whitespace-normal'>
            {row.original.name}
          </span>
        ),
      },
      {
        accessorKey: 'id',
        header: t('Stable node ID'),
        cell: ({ row }) => (
          <span className='font-mono text-xs break-all whitespace-normal'>
            {row.original.id}
          </span>
        ),
      },
      { accessorKey: 'protocol', header: t('Protocol') },
      {
        accessorKey: 'version_id',
        header: t('Connection version'),
        cell: ({ row }) => (
          <span className='font-mono text-xs break-all whitespace-normal'>
            {row.original.version_id}
          </span>
        ),
      },
      {
        accessorKey: 'available',
        header: t('Availability'),
        meta: { mobileBadge: true },
        cell: ({ row }) => (
          <StatusBadge
            copyable={false}
            variant={row.original.available ? 'success' : 'neutral'}
            label={row.original.available ? t('Available') : t('Needs refresh')}
          />
        ),
      },
      {
        accessorKey: 'supported',
        header: t('Transport'),
        cell: ({ row }) =>
          row.original.supported
            ? t('Transport supported')
            : t('Transport unavailable'),
      },
      ...(onVerify
        ? [
            {
              id: 'actions',
              header: t('Actions'),
              cell: ({ row }: { row: { original: SourceNode } }) => (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={!canVerifyNode(row.original)}
                  onClick={() => onVerify(row.original)}
                >
                  {t('Verify connection')}
                </Button>
              ),
            },
          ]
        : []),
    ],
    [t, onVerify]
  )
  const { table } = useDataTable({
    data: rows,
    columnFilters: [],
    globalFilter: search,
    onGlobalFilterChange: setSearch,
    manualFiltering: true,
    columns,
    getRowId: (row) => row.id,
    enableSorting: false,
    enableRowSelection: false,
  })
  return (
    <DataTablePage
      table={table}
      columns={columns}
      fixedHeight={false}
      paginationInFooter={false}
      compactPagination={compact}
      showPagination={table.getPageCount() > 1}
      toolbarProps={
        props.nodes.length
          ? {
              searchPlaceholder: t('Node name, protocol or ID'),
              hideViewOptions: true,
              hasAdditionalFilters: onlyReady,
              onReset: () => setOnlyReady(false),
              additionalSearch: (
                <Label>
                  <Checkbox
                    checked={onlyReady}
                    onCheckedChange={setOnlyReady}
                  />
                  {t('Ready to verify only')}
                </Label>
              ),
            }
          : null
      }
      emptyTitle={
        props.nodes.length
          ? t('No matching results')
          : t('Approve a review to create node versions')
      }
    />
  )
}
