// @ts-check
/**
 * Plain-language texts of the recording screens (panel in the page, new-action form, recording status).
 * Filled by the recording groups. The plain-language lint reads `allRecordCopyTexts()`. No text here ever holds a secret value.
 */
export const COPY_RECORD = {
  // ----- new action: another application than the one shown (G-E) --------------------------------------------------
  otherOriginBefore: 'This is another application than ',
  otherOriginAfter: '. Its actions are kept apart, with their own tool and their own Kiro entry.',
  // ----- the applications of this folder ---------------------------------------------------------------------------
  appSwitchLabel: 'Application',
  appSwitchFailed: 'The application could not be changed.',

  // ----- recording status: credentials still missing after "Save and add to Kiro" (G-E) -----------------------------
  credentialsMissingTitle: 'Credentials are still missing',
  credentialsMissingLead: 'The tool was added to Kiro, but it cannot work yet. Press "Add your credentials" before you use it in Kiro. Missing:',
  credentialsMissingLink: 'Add your credentials',
  // ----- after the tool was added to Kiro --------------------------------------------------------------------------
  doneAddedLead: 'Your tool is ready. Try it here, or use it in Kiro.',
  kiroAlreadyLead: 'This tool is already in Kiro: reload the tool servers panel there, or restart Kiro. You can change the connection or remove it here.',
};
/** The sentence shown when the address belongs to another application than the one shown. @param {string} origin */
export function otherOriginText(origin) {
  return `${COPY_RECORD.otherOriginBefore}${origin}${COPY_RECORD.otherOriginAfter}`;
}
/** Every text of this module, for the plain-language lint. */
export function allRecordCopyTexts() {
  return Object.values(COPY_RECORD);
}
