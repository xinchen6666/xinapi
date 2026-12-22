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
import { ArrowDown, Box, Laptop, Network } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'

import { DEFAULT_FEATURES } from '../../constants'
import { getFeatureIcon } from '../../lib/icon-mapper'

const stages = [
  {
    icon: Laptop,
    title: 'home.features.dualPlane.stageClient',
    detail: 'home.features.dualPlane.stageClientDesc',
    tech: 'API Key',
  },
  {
    icon: Box,
    title: 'home.features.dualPlane.stageControl',
    detail: 'home.features.dualPlane.stageControlDesc',
    tech: 'New API',
  },
  {
    icon: Network,
    title: 'home.features.dualPlane.stageData',
    detail: 'home.features.dualPlane.stageDataDesc',
    tech: 'CPR + Mihomo',
  },
]

export function Features() {
  const { t } = useTranslation()
  const [overview, ...capabilities] = DEFAULT_FEATURES
  return (
    <section
      className='gateway-container py-16 sm:py-20 lg:py-24'
      aria-labelledby='features-title'
    >
      <p className='gateway-kicker'>{t('home.features.sectionEyebrow')}</p>
      <h2 id='features-title' className='gateway-heading'>
        {t('home.features.sectionTitle')}
      </h2>
      <p className='gateway-copy mt-4 max-w-2xl text-base leading-7'>
        {t('home.features.sectionDesc')}
      </p>
      <div className='mt-8 grid items-start gap-7 sm:mt-12 lg:grid-cols-[1fr_1fr] lg:gap-16'>
        <div className='gateway-architecture rounded-[20px] border px-5 py-7 sm:p-9'>
          <h3 className='text-xl font-semibold text-balance'>
            {t(overview.title)}
          </h3>
          <p className='gateway-copy mt-3 text-sm leading-6'>
            {t(overview.description)}
          </p>
          <ol className='mt-7'>
            {stages.map(({ icon: Icon, title, detail, tech }, index) => (
              <li key={title}>
                {index > 0 && (
                  <ArrowDown
                    className='gateway-accent my-1.5 ms-2 size-5'
                    aria-hidden='true'
                  />
                )}
                <div className='flex items-start gap-3'>
                  <span className='gateway-accent bg-background grid size-9 shrink-0 place-items-center rounded-[10px] border shadow-xs'>
                    <Icon className='size-[18px]' aria-hidden='true' />
                  </span>
                  <div className='min-w-0 grow'>
                    <div className='flex flex-wrap items-center justify-between gap-x-2 gap-y-1'>
                      <span className='text-sm font-semibold'>{t(title)}</span>
                      <code className='gateway-accent text-xs font-semibold'>
                        {tech}
                      </code>
                    </div>
                    <p className='gateway-copy mt-1 text-[13px] leading-5'>
                      {t(detail)}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <Accordion defaultValue={['Network']} className='min-w-0'>
          {capabilities.map(({ title, description, iconName }) => (
            <AccordionItem key={title} value={iconName}>
              <AccordionTrigger className='min-h-14 items-center gap-3 py-4 text-[15px] leading-6 font-semibold wrap-anywhere hover:no-underline sm:text-base'>
                <span className='gateway-accent shrink-0' aria-hidden='true'>
                  {getFeatureIcon(iconName, 'size-5')}
                </span>
                {t(title)}
              </AccordionTrigger>
              <AccordionContent className='gateway-copy ps-8 pe-3 pb-5 leading-6 wrap-anywhere'>
                {t(description)}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  )
}
