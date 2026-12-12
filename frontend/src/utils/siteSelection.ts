import type { UserSiteSummaryOut } from '../types/api'

export const REAL_SITE_DISPLAY_LABEL = 'Live Physical Prototype'
export const SIM_SITE_DISPLAY_LABEL = 'Digital Twin (Lab-Tested Simulation)'

export const DIGITAL_TWIN_SUBTITLE =
  'Digital Twin Simulation · Built on real telemetry recorded from our previously tested MVP prototype — safe for demonstrations, does not operate physical pumps.'

export function getSiteDisplayLabel(
  site: Pick<UserSiteSummaryOut, 'mode'> | null | undefined,
): string {
  if (!site) return 'Loading site…'
  return site.mode === 'real' ? REAL_SITE_DISPLAY_LABEL : SIM_SITE_DISPLAY_LABEL
}

/**
 * Filter a user's authorized site list down to at most 2 clean primary options:
 * 1 primary real site ("Live Physical Prototype") + 1 primary simulation site
 * ("Digital Twin (Lab-Tested Simulation)"), hiding extra dev/bench/sandbox duplicates.
 */
export function selectPrimarySites(sites: UserSiteSummaryOut[]): UserSiteSummaryOut[] {
  const realSites = sites.filter((s) => s.mode === 'real')
  const simSites = sites.filter((s) => s.mode === 'simulation')

  const primaryReal =
    realSites.find((s) => s.name === 'AquaLoop Physical Prototype') ??
    realSites.find((s) => /physical|prototype/i.test(s.name) && !/sandbox|dev|test/i.test(s.name)) ??
    realSites.find((s) => !/sandbox|dev|test/i.test(s.name)) ??
    realSites[0] ??
    null

  const primarySim =
    simSites.find((s) => s.name === 'AquaLoop Digital Twin') ??
    simSites.find((s) => /digital twin/i.test(s.name) && !/sandbox|dev|test/i.test(s.name)) ??
    simSites.find((s) => !/sandbox|dev|test/i.test(s.name)) ??
    simSites[0] ??
    null

  const result: UserSiteSummaryOut[] = []
  if (primaryReal) result.push(primaryReal)
  if (primarySim) result.push(primarySim)
  return result
}
