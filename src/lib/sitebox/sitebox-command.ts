// `/securitybox [site]` (fork addition): open the list of connected sites.
// The command of both chat hooks ends here, so plain chat, Agent and Code
// answer it the same way. It never reaches a model.

import { isPhoneTurn } from '../remote-turn-caps'
import { useSiteBoxStore } from '../../stores/siteBoxStore'

/** What a turn the paired phone started gets instead of the dialog. */
export const SITE_BOX_AT_THE_COMPUTER =
  'The security box opens at the computer. Type /securitybox there to connect a site or to sign in. Nothing was changed.'

/**
 * Open the dialog, with `site` in its field. Only the button there connects
 * a site. The dialog belongs to this computer's screen: a turn the paired
 * phone started gets a line for the transcript instead, which is what this
 * answers then (null where the dialog opened).
 */
export function runSiteBoxCommand(convId: string | null | undefined, site: string): string | null {
  if (isPhoneTurn(convId)) return SITE_BOX_AT_THE_COMPUTER
  useSiteBoxStore.getState().openPanel(site.trim())
  return null
}
