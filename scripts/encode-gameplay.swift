import AppKit
import AVFoundation
import Foundation

struct Frame: Decodable { let file: String; let t: Double }
enum ClipError: Error { case arguments, frames, pixelBuffer, encode }

guard CommandLine.arguments.count == 3 else { throw ClipError.arguments }
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
let frames = try JSONDecoder().decode([Frame].self, from: Data(contentsOf: dir.appendingPathComponent("frames.json")))
func load(_ f: Frame) throws -> CGImage {
    let bytes = try Data(contentsOf: dir.appendingPathComponent(f.file))
    guard let image = NSBitmapImageRep(data: bytes)?.cgImage else { throw ClipError.frames }
    return image
}
guard let start = frames.first, frames.count > 1 else { throw ClipError.frames }
let first = try load(start), width = first.width / 2 * 2, height = first.height / 2 * 2
let audioURL = dir.appendingPathComponent("race.m4a")
let withAudio = FileManager.default.fileExists(atPath: audioURL.path)
let picture = withAudio ? dir.appendingPathComponent(UUID().uuidString + ".mp4") : output
defer { if withAudio { try? FileManager.default.removeItem(at: picture) } }
let writer = try AVAssetWriter(outputURL: picture, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 4500000]
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height
])
writer.shouldOptimizeForNetworkUse = true
writer.add(input)
guard writer.startWriting() else { throw writer.error ?? ClipError.encode }
writer.startSession(atSourceTime: .zero)
let color = CGColorSpaceCreateDeviceRGB()
for f in frames {
    try autoreleasepool {
        while !input.isReadyForMoreMediaData && writer.status == .writing { Thread.sleep(forTimeInterval: 0.003) }
        guard writer.status == .writing else { throw writer.error ?? ClipError.encode }
        var pixelBuffer: CVPixelBuffer?
        guard let pool = adaptor.pixelBufferPool,
              CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pixelBuffer) == kCVReturnSuccess,
              let buffer = pixelBuffer else { throw ClipError.pixelBuffer }
        CVPixelBufferLockBaseAddress(buffer, [])
        do {
            defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
            guard let context = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height,
                bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: color,
                bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)
            else { throw ClipError.pixelBuffer }
            context.draw(try load(f), in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        let time = CMTime(seconds: f.t - start.t, preferredTimescale: 60000)
        guard adaptor.append(buffer, withPresentationTime: time) else { throw writer.error ?? ClipError.encode }
    }
}
input.markAsFinished()
let finished = DispatchSemaphore(value: 0)
writer.finishWriting { finished.signal() }
finished.wait()
guard writer.status == .completed else { throw writer.error ?? ClipError.encode }
if withAudio {
    let composition = AVMutableComposition()
    let movie = AVURLAsset(url: picture), sound = AVURLAsset(url: audioURL)
    let offset = try JSONDecoder().decode(Double.self, from: Data(contentsOf: dir.appendingPathComponent("audio-offset.json")))
    guard let video = try await movie.loadTracks(withMediaType: .video).first,
          let audio = try await sound.loadTracks(withMediaType: .audio).first,
          let pictureTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid),
          let soundTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { throw ClipError.encode }
    let duration = try await movie.load(.duration)
    let audioRange = try await audio.load(.timeRange)
    let startAt = CMTime(seconds: max(0, offset), preferredTimescale: 48000)
    let trim = CMTime(seconds: max(0, -offset), preferredTimescale: 48000)
    let length = CMTimeMinimum(audioRange.duration - trim, duration - startAt)
    guard length.seconds > 0 else { throw ClipError.frames }
    try pictureTrack.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: video, at: .zero)
    try soundTrack.insertTimeRange(CMTimeRange(start: audioRange.start + trim, duration: length), of: audio, at: startAt)
    guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough)
    else { throw ClipError.encode }
    if #available(macOS 15.0, *) { try await export.export(to: output, as: .mp4) }
    else { throw ClipError.encode }
}
print(width, height, frames.count, frames[frames.count-1].t - start.t)
