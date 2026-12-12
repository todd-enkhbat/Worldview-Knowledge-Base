import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { mailboxTemplate } from '../server/connections/driveInbox.ts'
import { GoogleDriveConnection } from '../server/connections/googleDrive.ts'
import { mailboxConfig } from '../server/everywhere/mailbox.ts'
import { openWorldDb } from '../server/worldDb.ts'

const [command, id, path, ...read] = process.argv.slice(2)
if (command === 'template') {
  const dir = resolve('data/everywhere-plugin')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'Worldview ChatGPT Inbox.txt')
  writeFileSync(file, mailboxTemplate, { flag: 'wx', mode: 0o600 })
  console.log(file)
} else if (command === 'pair' && id && path) {
  const workspace = resolve(path)
  if (!existsSync(join(workspace, 'world.sqlite'))) throw Error('Select an existing Mac workspace.')
  const file = join(workspace, 'connections', 'worldview-inbox.private.json')
  if (existsSync(file)) throw Error('This workspace already has a paired inbox.')
  const db = openWorldDb(':memory:')
  try {
    const drive = new GoogleDriveConnection({ db, blobDir: join(workspace, 'blobs') })
    const account = await drive.mailboxAccountHash()
    const config = mailboxConfig.parse({ version: 1, id, workspace, account, read })
    await drive.privateInbox(account).verify(id)
    writeFileSync(file, JSON.stringify(config), { flag: 'wx', mode: 0o600 })
    console.log('Paired the private inbox. Restart Worldview on the Mac.')
  } finally {
    db.close()
  }
} else {
  throw Error('Use template, or pair FILE_ID WORKSPACE [memory] [people].')
}
