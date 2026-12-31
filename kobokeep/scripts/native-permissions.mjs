// Adds the camera permission to the freshly generated native projects.
import { readFileSync, writeFileSync } from 'node:fs'
const platform = process.argv[2]
const [file, marker, addition] = platform === 'android'
  ? ['android/app/src/main/AndroidManifest.xml', '</manifest>', '<uses-permission android:name="android.permission.CAMERA" />\n<uses-feature android:name="android.hardware.camera" android:required="false" />\n']
  : ['ios/App/App/Info.plist', '</dict>\n</plist>', '<key>NSCameraUsageDescription</key>\n<string>The camera scans product barcodes.</string>\n']
const text = readFileSync(file, 'utf8')
const at = text.lastIndexOf(marker)
if (at < 0) throw new Error(`Marker not found in ${file}`)
if (!text.includes(platform === 'android' ? 'permission.CAMERA' : 'NSCameraUsageDescription'))
  writeFileSync(file, text.slice(0, at) + addition + text.slice(at))
