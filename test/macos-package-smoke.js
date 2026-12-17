'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const asar = require('@electron/asar')
const { loadApplicationService, makeMockApp, tempDir, SERVICE_PATH } = require('./helpers/mock-electron')

const projectRoot = path.resolve(__dirname, '..')
const packageJson = require(path.join(projectRoot, 'package.json'))

function archName(arch) {
  if (arch === 'x64') return 'x86_64'
  if (arch === 'arm64') return 'arm64'
  throw new Error('Unsupported macOS architecture: ' + arch)
}

function verifyArchitecture(binary, arch) {
  const output = execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim()
  const expected = archName(arch)
  assert(output.split(/\s+/).includes(expected), `${binary} must include ${expected}, got: ${output}`)
}

function verifyFaststart(file) {
  const data = fs.readFileSync(file)
  let hasMoov = false
  for (let offset = 0; offset + 8 <= data.length;) {
    const type = data.toString('ascii', offset + 4, offset + 8)
    const size = data.readUInt32BE(offset)
    assert(size >= 8 && offset + size <= data.length, `Invalid MP4 box: ${type}`)
    if (type === 'moov') hasMoov = true
    if (type === 'mdat') {
      assert(hasMoov, 'MP4 moov must precede mdat')
      return
    }
    offset += size
  }
  assert.fail('MP4 has no mdat box')
}

function plistValue(plist, key) {
  return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plist], { encoding: 'utf8' }).trim()
}

async function verifyFixtureMerge(ffmpeg) {
  const work = tempDir('bili-mac-merge-')
  process.env.FFMPEG_BIN = ffmpeg
  try {
    const video = path.join(work, 'video.tmp')
    const audio = path.join(work, 'audio.tmp')
    const output = path.join(work, 'result.mp4')
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=10',
      '-t', '1', '-an', '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', video])
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000',
      '-t', '1', '-vn', '-c:a', 'aac',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', audio])
    const { ApplicationService } = loadApplicationService({ app: makeMockApp({ isPackaged: true }) })
    const service = new ApplicationService()
    const signal = new AbortController().signal
    await service.mergeStreams(video, audio, output, signal)
    assert(fs.statSync(output).size > 0, 'Merged MP4 must not be empty')
    verifyFaststart(output)
    execFileSync(ffmpeg, ['-v', 'error', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'])
    console.log('packaged ffmpeg: mpeg4 + AAC merge → faststart MP4')

    const rawAudio = path.join(work, 'audio-only.m4s')
    const m4a = path.join(work, 'audio-only.m4a')
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000',
      '-t', '1', '-vn', '-c:a', 'aac',
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', rawAudio])
    await service.remuxAudio(rawAudio, m4a, signal)
    assert(fs.statSync(m4a).size > 0, 'Remuxed M4A must not be empty')
    verifyFaststart(m4a)
    const header = fs.readFileSync(m4a).subarray(0, 16)
    assert.equal(header.toString('ascii', 4, 8), 'ftyp')
    assert.equal(header.toString('ascii', 8, 12), 'M4A ', 'Audio-only remux must use M4A brand')
    const info = spawnSync(ffmpeg, ['-hide_banner', '-i', m4a], { encoding: 'utf8' }).stderr
    assert.match(info, /Stream #0:\d+.*Audio:/)
    assert.doesNotMatch(info, /Stream #0:\d+.*Video:/)
    console.log('packaged ffmpeg: AAC remux → M4A (audio-only, faststart)')
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

async function main() {
  assert.equal(process.platform, 'darwin', 'macOS package smoke must run on macOS')
  const [arch, explicitDmg] = process.argv.slice(2)
  if (!arch) throw new Error('Usage: node test/macos-package-smoke.js <x64|arm64> [dmg path]')
  archName(arch)

  const dmg = path.resolve(explicitDmg || path.join(projectRoot, 'dist-electron',
    `${packageJson.build?.productName || 'BiliDownloader'}-${packageJson.version}-macos-${arch}.dmg`))
  assert(fs.existsSync(dmg), 'DMG not found: ' + dmg)
  assert(fs.statSync(dmg).size > 0, 'DMG is empty: ' + dmg)

  const work = tempDir('bili-mac-smoke-')
  const mount = path.join(work, 'mounted')
  fs.mkdirSync(mount)
  let attached = false
  try {
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg], { stdio: 'pipe' })
    attached = true
    const apps = fs.readdirSync(mount).filter(name => name.endsWith('.app'))
    assert.deepEqual(apps, ['BiliDownloader.app'], 'DMG must contain BiliDownloader.app')
    const app = path.join(mount, 'BiliDownloader.app')
    const contents = path.join(app, 'Contents')
    const plist = path.join(contents, 'Info.plist')
    assert.equal(plistValue(plist, 'CFBundleIdentifier'), 'com.bilidownloader.app')
    assert.equal(plistValue(plist, 'CFBundleShortVersionString'), packageJson.version)

    const executable = path.join(contents, 'MacOS', 'BiliDownloader')
    assert(fs.existsSync(executable), 'Application executable is missing')
    verifyArchitecture(executable, arch)
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' })

    const resources = path.join(contents, 'Resources')
    const archive = path.join(resources, 'app.asar')
    assert(fs.existsSync(archive), 'app.asar is missing')
    const files = asar.listPackage(archive)
    for (const expected of ['/package.json', '/electron/main.js', '/electron/application-service.js', '/frontend/dist/index.html']) {
      assert(files.includes(expected), `app.asar is missing ${expected}`)
    }
    const asarHeader = asar.getRawHeader(archive).header
    const ffmpegEntry = asarHeader.files?.node_modules?.files?.['ffmpeg-static']?.files?.ffmpeg
    assert.equal(ffmpegEntry?.unpacked, true, 'ffmpeg must be unpacked from app.asar')
    const shippedService = asar.extractFile(archive, 'electron/application-service.js').toString('utf8')
    assert.equal(shippedService.replaceAll('\r\n', '\n'),
      fs.readFileSync(SERVICE_PATH, 'utf8').replaceAll('\r\n', '\n'))

    const ffmpeg = path.join(resources, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', 'ffmpeg')
    assert(fs.existsSync(ffmpeg), 'Unpacked ffmpeg is missing')
    assert(fs.statSync(ffmpeg).mode & 0o111, 'Unpacked ffmpeg is not executable')
    verifyArchitecture(ffmpeg, arch)
    const version = execFileSync(ffmpeg, ['-version'], { encoding: 'utf8' })
    assert(version.includes('ffmpeg version'), 'Unpacked ffmpeg failed to run')
    const packageDir = path.dirname(ffmpeg)
    for (const license of ['LICENSE', 'ffmpeg.LICENSE', 'ffmpeg.README']) {
      assert(fs.existsSync(path.join(packageDir, license)), `ffmpeg-static ${license} is missing`)
    }

    await verifyFixtureMerge(ffmpeg)
    console.log(`${arch}: ${path.basename(dmg)} verified`)
  } finally {
    if (attached) {
      try { execFileSync('hdiutil', ['detach', mount, '-quiet', '-force'], { stdio: 'pipe' }) } catch {}
    }
    fs.rmSync(work, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
