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
import { z } from 'zod'

import type { AccountEgressTarget, EgressSelection } from '../types'

export const egressSelectionSchema = z
  .object({
    egress_mode: z.enum(['direct', 'subscription_node', 'custom_proxy']),
    source_id: z.string(),
    node_id: z.string(),
    proxy_id: z.string(),
  })
  .superRefine((value, ctx) => {
    const fields: Array<'source_id' | 'node_id' | 'proxy_id'> = []
    if (value.egress_mode === 'subscription_node') {
      fields.push('source_id', 'node_id')
    }
    if (value.egress_mode === 'custom_proxy') fields.push('proxy_id')
    for (const field of fields) {
      const valid =
        field === 'proxy_id'
          ? value[field].trim().length > 0
          : z.uuid().safeParse(value[field]).success
      if (!valid) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'Choose an egress target.',
        })
      }
    }
  })

const authorizationFields = {
  provider: z.enum(['openai', 'xai']),
  name: z
    .string()
    .trim()
    .min(1)
    .refine((value) => [...value].length <= 100),
}

export const authorizationStartSchema = z.object({
  ...authorizationFields,
  egress: egressSelectionSchema.optional(),
})
export type AuthorizationStartValues = z.infer<typeof authorizationStartSchema>

export const credentialImportSchema = z
  .object({
    ...authorizationFields,
    method: z.enum(['access_token', 'refresh_token', 'json']),
    egress: egressSelectionSchema,
  })
  .superRefine((value, ctx) => {
    if (value.provider === 'xai' && value.method !== 'json') {
      ctx.addIssue({
        code: 'custom',
        path: ['method'],
        message: 'Use the xAI OAuth JSON import.',
      })
    }
  })
export type CredentialImportValues = z.infer<typeof credentialImportSchema>

export const automaticLoginSchema = z.object({
  name: authorizationFields.name,
  egress: egressSelectionSchema.optional(),
})
export type AutomaticLoginValues = z.infer<typeof automaticLoginSchema>

export const automaticLoginCredentialsSchema = z.object({
  email: z.email().max(254),
  password: z
    .string()
    .min(1)
    .refine((value) => [...value].length <= 1024),
  totp_secret: z.string().refine((value) => [...value].length <= 256),
})

export const customProxySchema = z.object({ name: authorizationFields.name })
export type CustomProxyValues = z.infer<typeof customProxySchema>

export const customProxyAddressSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    try {
      const address = new URL(value)
      const http = address.protocol === 'http:' || address.protocol === 'https:'
      const socks =
        address.protocol === 'socks5:' || address.protocol === 'socks5h:'
      if (
        !address.hostname ||
        (!http && !socks) ||
        (socks && Number(address.port) < 1)
      ) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Enter an HTTP(S) or SOCKS5 proxy address. SOCKS5 requires an explicit port.',
        })
      }
    } catch {
      ctx.addIssue({
        code: 'custom',
        message:
          'Enter an HTTP(S) or SOCKS5 proxy address. SOCKS5 requires an explicit port.',
      })
    }
  })

export const accountEgressSchema = z.object({ egress: egressSelectionSchema })
export type AccountEgressValues = z.infer<typeof accountEgressSchema>

export const EMPTY_EGRESS: EgressSelection = {
  egress_mode: 'direct',
  source_id: '',
  node_id: '',
  proxy_id: '',
}

export function accountEgressTarget(
  value: EgressSelection
): AccountEgressTarget {
  switch (value.egress_mode) {
    case 'subscription_node':
      return {
        egress_mode: value.egress_mode,
        source_id: value.source_id,
        node_id: value.node_id,
      }
    case 'custom_proxy':
      return { egress_mode: value.egress_mode, proxy_id: value.proxy_id }
    case 'direct':
      return { egress_mode: value.egress_mode }
  }
}
