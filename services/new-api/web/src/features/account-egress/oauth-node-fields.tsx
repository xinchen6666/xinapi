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
import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  listSources,
  sourceDetail,
} from '@/features/subscription-preview/source-api'

import type { AccountOAuthStartValues } from './lib/oauth-schema'

type NodeSelection = { source_id: string; node_id: string }
type NodeProps = {
  selected: NodeSelection
  onSelectionChange: (value: NodeSelection) => void
  userId: number
  sessionId: string
  disabled: boolean
  invalid?: boolean
}

export function OAuthNodeFields(props: {
  form: UseFormReturn<AccountOAuthStartValues>
  userId: number
  sessionId: string
  disabled: boolean
}) {
  const source_id = useWatch({ control: props.form.control, name: 'source_id' })
  const node_id = useWatch({ control: props.form.control, name: 'node_id' })
  return (
    <ApprovedNodeFields
      selected={{ source_id, node_id }}
      onSelectionChange={(value) => {
        props.form.setValue('source_id', value.source_id, {
          shouldValidate: true,
        })
        props.form.setValue('node_id', value.node_id, { shouldValidate: true })
      }}
      userId={props.userId}
      sessionId={props.sessionId}
      disabled={props.disabled}
      invalid={
        !!props.form.formState.errors.source_id ||
        !!props.form.formState.errors.node_id
      }
    />
  )
}

export function ApprovedNodeFields(props: NodeProps) {
  const { t } = useTranslation()
  const id = useId()
  const sourceId = props.selected.source_id
  const sources = useQuery({
    queryKey: [
      'account-egress',
      props.userId,
      'egress-options',
      props.sessionId,
      'sources',
    ],
    queryFn: ({ signal }) => listSources(signal),
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const detail = useQuery({
    queryKey: [
      'account-egress',
      props.userId,
      'egress-options',
      props.sessionId,
      'source',
      sourceId,
    ],
    queryFn: ({ signal }) => sourceDetail(sourceId, signal),
    enabled: !!sourceId,
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const sourceItems = [
    { value: '', label: t('Select an approved source') },
    ...(sources.data ?? [])
      .filter((item) => item.approved_version > 0 && item.node_count > 0)
      .map((item) => ({ value: item.id, label: item.name })),
  ]
  const nodeItems = [
    { value: '', label: t('Select an approved node') },
    ...(detail.data?.nodes ?? [])
      .filter((node) => node.available && !!node.version_id)
      .map((node) => ({ value: node.id, label: node.name })),
  ]
  if (sources.isError || detail.isError) {
    return (
      <ErrorState
        className='min-h-32'
        title={t('Approved nodes are unavailable')}
        onRetry={() => {
          void sources.refetch()
          if (sourceId) void detail.refetch()
        }}
      />
    )
  }
  return (
    <>
      <Field
        data-invalid={props.invalid}
        data-disabled={props.disabled || sources.isPending}
      >
        <FieldLabel htmlFor={`${id}-source`}>{t('Approved source')}</FieldLabel>
        <Select
          items={sourceItems}
          value={sourceId}
          disabled={props.disabled || sources.isPending}
          onValueChange={(value) =>
            props.onSelectionChange({ source_id: value ?? '', node_id: '' })
          }
        >
          <SelectTrigger
            id={`${id}-source`}
            className='w-full'
            aria-invalid={props.invalid}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {sourceItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field
        data-invalid={props.invalid}
        data-disabled={props.disabled || !sourceId || detail.isPending}
      >
        <FieldLabel htmlFor={`${id}-node`}>{t('Approved node')}</FieldLabel>
        <Select
          items={nodeItems}
          value={props.selected.node_id}
          disabled={props.disabled || !sourceId || detail.isPending}
          onValueChange={(value) =>
            props.onSelectionChange({
              source_id: sourceId,
              node_id: value ?? '',
            })
          }
        >
          <SelectTrigger
            id={`${id}-node`}
            className='w-full'
            aria-invalid={props.invalid}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {nodeItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>
          {t('The selected approved node is used as the account egress.')}
        </FieldDescription>
        {sourceId && detail.isSuccess && nodeItems.length === 1 && (
          <FieldDescription>
            {t('Approve an available node in Subscription Preview first.')}
          </FieldDescription>
        )}
        {props.invalid && (
          <FieldError>
            {t('Select an approved source and an available node.')}
          </FieldError>
        )}
      </Field>
    </>
  )
}
