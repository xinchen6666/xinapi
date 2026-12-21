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
import i18next from 'i18next'
import { useEffect, useState } from 'react'

import { isHttpUrl } from '@/lib/content-format'
import { handleServerError } from '@/lib/handle-server-error'

import { getHomePageContent } from '../api'
import type { HomePageContentResult } from '../types'

const STORAGE_KEY = 'home_page_content'

/**
 * Hook to load and manage custom home page content
 * Supports both Markdown/HTML content and iframe URLs
 */
export function useHomePageContent(): HomePageContentResult {
  const [page, setPage] = useState(() => {
    try {
      const cached = localStorage.getItem(STORAGE_KEY)
      return { content: cached ?? '', isLoaded: cached !== null }
    } catch {
      return { content: '', isLoaded: false }
    }
  })

  useEffect(() => {
    let mounted = true

    const loadContent = async () => {
      try {
        const response = await getHomePageContent()
        if (!mounted) return

        const content = response.success && response.data ? response.data : ''
        setPage({ content, isLoaded: true })
        try {
          // An empty cached value also makes the default home ready on revisit.
          localStorage.setItem(STORAGE_KEY, content)
        } catch {
          // Storage is optional; the fetched page is already ready to display.
        }
      } catch (error) {
        if (!mounted) return
        handleServerError(error, i18next.t('Failed to load home page content'))
      } finally {
        if (mounted) {
          setPage((current) => ({ ...current, isLoaded: true }))
        }
      }
    }

    void loadContent()

    return () => {
      mounted = false
    }
  }, [])

  return { ...page, isUrl: isHttpUrl(page.content) }
}
