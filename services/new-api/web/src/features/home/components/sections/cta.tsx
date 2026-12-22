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

import { HeroButtons } from '../hero-buttons'

export function CTA(props: { isAuthenticated: boolean }) {
  const { t } = useTranslation()
  return (
    <section
      className='gateway-container flex flex-col gap-7 py-14 max-sm:text-center sm:py-20 lg:flex-row lg:items-center lg:justify-between'
      aria-labelledby='start-title'
    >
      <div className='max-w-xl'>
        <h2
          id='start-title'
          className='text-2xl leading-tight font-bold tracking-tight text-balance sm:text-3xl'
        >
          {t('home.cta.titlePrimary')}{' '}
          <span className='gateway-accent'>{t('home.cta.titleHighlight')}</span>
        </h2>
        <p className='gateway-copy mt-3 text-sm leading-6 text-pretty sm:text-base'>
          {t('home.cta.desc')}
        </p>
      </div>
      <HeroButtons isAuthenticated={props.isAuthenticated} placement='cta' />
    </section>
  )
}
