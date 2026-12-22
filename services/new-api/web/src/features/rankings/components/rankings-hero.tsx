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

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

import type { RankingPeriod } from '../types'

const PERIODS: { id: RankingPeriod; labelKey: string }[] = [
  { id: 'today', labelKey: 'Today' },
  { id: 'week', labelKey: 'Week' },
  { id: 'month', labelKey: 'Month' },
  { id: 'year', labelKey: 'Year' },
]

type RankingsHeroProps = {
  period: RankingPeriod
  onPeriodChange: (period: RankingPeriod) => void
}

export function RankingsHero(props: RankingsHeroProps) {
  const { t } = useTranslation()

  return (
    <section className='space-y-5'>
      <div className='space-y-2'>
        <h1 className='public-heading'>{t('Rankings')}</h1>
        <p className='gateway-copy max-w-2xl text-sm leading-6 sm:text-base'>
          {t(
            'Discover the most-used models and rising vendors on the platform, updated from live usage data.'
          )}
        </p>
      </div>

      <ToggleGroup
        aria-label={t('Period')}
        className='bg-background grid w-full grid-cols-4 rounded-[14px] border p-1 shadow-xs sm:flex sm:w-fit'
        value={[props.period]}
        spacing={1}
        onValueChange={(values) => {
          const selected = PERIODS.find((period) => period.id === values[0])
          if (selected) props.onPeriodChange(selected.id)
        }}
      >
        {PERIODS.map((period) => (
          <ToggleGroupItem
            key={period.id}
            value={period.id}
            className='text-muted-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground h-auto min-h-10 min-w-0 rounded-[10px] px-1 text-[13px] wrap-anywhere whitespace-normal sm:px-5 sm:text-sm'
          >
            {t(period.labelKey)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </section>
  )
}
