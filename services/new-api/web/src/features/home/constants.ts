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
/**
 * Home page constants
 * Structured metadata for the unified AI gateway & deterministic egress portal
 */
import type { TFunction } from 'i18next'

// Hero section - Gateway Features
export const GATEWAY_FEATURES = [
  'home.gateway.controlPlaneIsolation',
  'home.gateway.deterministicEgress',
  'home.gateway.staticNodeApproval',
  'home.gateway.sessionOwnedOAuth',
  'home.gateway.explicitGroupGrant',
  'home.gateway.routeGenerationPool',
  'home.gateway.duplexResponses',
  'home.gateway.verifiedLedger',
] as const

// Stats section - Default architecture metrics
export const DEFAULT_STATS = [
  {
    id: 'topology',
    value: 5,
    unit: 'home.stats.topology.unit',
    description: 'home.stats.topology.label',
    detail: 'home.stats.topology.detail',
  },
  {
    id: 'planes',
    value: 2,
    unit: 'home.stats.planes.unit',
    description: 'home.stats.planes.label',
    detail: 'home.stats.planes.detail',
  },
  {
    id: 'scopes',
    value: 5,
    unit: 'home.stats.scopes.unit',
    description: 'home.stats.scopes.label',
    detail: 'home.stats.scopes.detail',
  },
  {
    id: 'transports',
    value: 3,
    unit: 'home.stats.transports.unit',
    description: 'home.stats.transports.label',
    detail: 'home.stats.transports.detail',
  },
] as const

// Features section - Default architecture pillars
export const DEFAULT_FEATURES = [
  {
    title: 'home.features.dualPlane.title',
    description: 'home.features.dualPlane.desc',
    iconName: 'Layers',
  },
  {
    title: 'home.features.egress.title',
    description: 'home.features.egress.desc',
    iconName: 'Network',
  },
  {
    title: 'home.features.subscription.title',
    description: 'home.features.subscription.desc',
    iconName: 'Shield',
  },
  {
    title: 'home.features.responses.title',
    description: 'home.features.responses.desc',
    iconName: 'Terminal',
  },
  {
    title: 'home.features.oauth.title',
    description: 'home.features.oauth.desc',
    iconName: 'KeyRound',
  },
  {
    title: 'home.features.grant.title',
    description: 'home.features.grant.desc',
    iconName: 'Users',
  },
  {
    title: 'home.features.ledger.title',
    description: 'home.features.ledger.desc',
    iconName: 'Activity',
  },
  {
    title: 'home.features.compose.title',
    description: 'home.features.compose.desc',
    iconName: 'Server',
  },
] as const

export function getGatewayFeatures(t: TFunction) {
  return GATEWAY_FEATURES.map((feature) => t(feature))
}
