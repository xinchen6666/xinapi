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
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useMediaQuery } from '@/hooks'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { AccountSummary } from './types'

const statuses = [
  { value: 'normal', label: 'Normal', key: 'normal', variant: 'success' },
  { value: 'error', label: 'Error', key: 'error', variant: 'danger' },
  {
    value: 'rate_limited',
    label: 'Rate limited',
    key: 'rateLimited',
    variant: 'warning',
  },
  {
    value: 'quota_exhausted',
    label: 'Quota exhausted',
    key: 'quotaExhausted',
    variant: 'danger',
  },
  {
    value: 'quota_paused',
    label: 'Quota paused',
    key: 'quotaPaused',
    variant: 'warning',
  },
  { value: 'disabled', label: 'Disabled', key: 'disabled', variant: 'neutral' },
] as const

export function AccountStatusBadge(props: {
  status: string
  enabled: boolean
}) {
  const { t } = useTranslation()
  const status = statuses.find(
    (item) => item.value === (props.enabled ? props.status : 'disabled')
  )
  return (
    <StatusBadge
      label={t(status?.label ?? 'Unknown')}
      variant={status?.variant}
      copyable={false}
    />
  )
}

export function AccountStatusFilter(props: {
  summary?: AccountSummary
  value: string
  onChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const compact = useMediaQuery('(max-width: 900px)')
  const options = [
    { value: 'all', label: 'All', key: 'total' } as const,
    ...statuses,
  ].map((item) => {
    const count = props.summary?.[item.key]
    return {
      value: item.value,
      label: t(item.label),
      count: count == null ? '—' : formatNumber(count, locale),
    }
  })
  const selected = props.value || 'all'
  const choose = (value: string | null) => {
    if (value && value !== selected) {
      props.onChange(value === 'all' ? '' : value)
    }
  }
  if (compact) {
    const items = options.map(({ value, label, count }) => ({
      value,
      label: `${label} (${count})`,
    }))
    return (
      <Select items={items} value={selected} onValueChange={choose}>
        <SelectTrigger aria-label={t('Account status')} className='w-full'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    )
  }
  return (
    <ToggleGroup
      value={[selected]}
      onValueChange={(values) => choose(values[0] ?? null)}
      aria-label={t('Account status')}
      className='max-w-full flex-wrap'
      spacing={1}
    >
      {options.map(({ value, label, count }) => (
        <ToggleGroupItem key={value} value={value} className='gap-1.5'>
          {label}
          <Badge
            variant={value === selected ? 'default' : 'secondary'}
            className='tabular-nums'
          >
            {count}
          </Badge>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
