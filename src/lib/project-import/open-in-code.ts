// Import projects (fork addition): hand an imported project to the Code tab.
//
// What the Code button of the sidebar and the folder button of the Code tab
// do, in one step: the folder becomes the working folder, and the app goes to
// the Code tab. No conversation is made: "New" there starts one.
//
// A folder under the agent workspace is a place the agent may work in
// without a pick (is_app_work_dir, src-tauri/src/commands/filesystem.rs), so
// no dialog stands in between.

import { useChatStore } from '../../stores/chatStore'
import { useCodexStore } from '../../stores/codexStore'
import { useUIStore } from '../../stores/uiStore'
import { latestConversationOfMode } from '../conversation-mode'

export function openInCode(path: string): void {
  const codex = useCodexStore.getState()
  codex.setWorkingDirectory(path)
  codex.setChatMode('codex')
  const chat = useChatStore.getState()
  chat.setActiveConversation(latestConversationOfMode(chat.conversations, 'codex'))
  useUIStore.getState().setView('chat')
}
