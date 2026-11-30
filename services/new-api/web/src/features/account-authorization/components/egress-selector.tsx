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
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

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
import { ApprovedNodeFields } from '@/features/account-egress/oauth-node-fields'

import type { EgressSelection } from '../types'
import { CustomProxyField } from './custom-proxy-field'

type Props = {
  value: EgressSelection
  onChange: (value: EgressSelection) => void
  userId: number
  sessionId: string
  disabled?: boolean
  invalid?: boolean
}

export function EgressSelector(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const items = [
    { value: 'direct', label: t('Direct connection') },
    { value: 'subscription_node', label: t('Subscription node') },
    { value: 'custom_proxy', label: t('Custom proxy') },
  ]
  return (
    <>
      <Field data-disabled={props.disabled} data-invalid={props.invalid}>
        <FieldLabel htmlFor={id}>{t('Account egress')}</FieldLabel>
        <Select
          items={items}
          value={props.value.egress_mode}
          disabled={props.disabled}
          onValueChange={(value) => {
            if (
              value === 'direct' ||
              value === 'subscription_node' ||
              value === 'custom_proxy'
            ) {
              props.onChange({
                egress_mode: value,
                source_id: '',
                node_id: '',
                proxy_id: '',
              })
            }
          }}
        >
          <SelectTrigger
            id={id}
            className='w-full'
            aria-invalid={props.invalid}
          >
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
        <FieldDescription>
          {t(
            'Server-side authorization and future account requests use this egress. Your browser uses its own connection.'
          )}
        </FieldDescription>
        {props.value.egress_mode === 'direct' && (
          <FieldDescription>
            {t('Direct connection uses the server network without a proxy.')}
          </FieldDescription>
        )}
      </Field>
      {props.value.egress_mode === 'subscription_node' && (
        <ApprovedNodeFields
          selected={props.value}
          onSelectionChange={(selected) =>
            props.onChange({ ...props.value, ...selected })
          }
          userId={props.userId}
          sessionId={props.sessionId}
          disabled={!!props.disabled}
          invalid={props.invalid}
        />
      )}
      {props.value.egress_mode === 'custom_proxy' && (
        <CustomProxyField
          value={props.value.proxy_id}
          onChange={(proxy_id) => props.onChange({ ...props.value, proxy_id })}
          userId={props.userId}
          sessionId={props.sessionId}
          disabled={props.disabled}
          invalid={props.invalid}
        />
      )}
      {props.invalid && (
        <FieldError>
          {t(
            'Choose an enabled proxy or an approved source and available node.'
          )}
        </FieldError>
      )}
    </>
  )
}
