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
import { Database, Layers, LockKeyhole, Radio } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { DEFAULT_STATS } from '../../constants'

export function Stats() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const icons = {
    topology: Database,
    planes: Layers,
    scopes: LockKeyhole,
    transports: Radio,
  }
  return (
    <div className='border-y'>
      <dl className='gateway-container grid grid-cols-2 gap-y-7 py-8 sm:py-10 lg:grid-cols-4'>
        {DEFAULT_STATS.map((spec) => {
          const Icon = icons[spec.id]
          return (
            <div
              key={spec.id}
              className='flex min-w-0 flex-col gap-2.5 px-3 wrap-anywhere even:border-s sm:px-6 lg:border-s lg:px-8 lg:first:border-0 lg:first:ps-0 lg:last:pe-0'
            >
              <dt className='sr-only'>{t(spec.description)}</dt>
              <dd className='flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold sm:gap-x-3'>
                <Icon
                  className='gateway-accent size-5 sm:size-6'
                  strokeWidth={1.75}
                  aria-hidden='true'
                />
                <strong className='text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums sm:text-[2rem]'>
                  {formatNumber(spec.value, locale)}
                </strong>
                {t(spec.unit)}
              </dd>
              <dd className='text-muted-foreground text-xs leading-5 text-pretty sm:text-[13px]'>
                {t(spec.detail)}
              </dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}
