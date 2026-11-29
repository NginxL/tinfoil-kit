require 'digest'
require 'fileutils'

# Google's LiteRT-LM for iOS, which runs Gemma on an iPhone or iPad without Apple Intelligence (Gemma.swift): the
# framework of its C library that Google publishes with each release, as its own Swift package takes it, fetched once
# and checked against the SHA-256 that package names. Git leaves it out: anyone can fetch the same file and compare.
litert = {
  url: 'https://github.com/google-ai-edge/LiteRT-LM/releases/download/v0.19.1/CLiteRTLM.xcframework.zip',
  sha256: '21cf294b3dfdd9c8166b0f7934ed392d5c69c8bfa57cd1a20e341a7d16874017',
}
frameworks = File.join(__dir__, 'Frameworks')
stamp = File.join(frameworks, 'CLiteRTLM.sha256')
unless File.exist?(stamp) && File.read(stamp).strip == litert[:sha256]
  zip = File.join(frameworks, 'CLiteRTLM.xcframework.zip')
  FileUtils.rm_rf(frameworks)
  FileUtils.mkdir_p(frameworks)
  system('curl', '-fsSL', '--retry', '3', '-o', zip, litert[:url]) or raise "Couldn't download #{litert[:url]}"
  got = Digest::SHA256.file(zip).hexdigest
  raise "#{litert[:url]} has SHA-256 #{got}, not #{litert[:sha256]}" unless got == litert[:sha256]
  system('unzip', '-q', zip, '-d', frameworks) or raise "Couldn't unzip #{zip}"
  File.delete(zip)
  File.write(stamp, litert[:sha256])
end

Pod::Spec.new do |s|
  s.name           = 'KitFiles'
  s.version        = '1.0.0'
  s.summary        = "The phone app's downloads, book files, the kit at home and the phone's own AI"
  s.homepage       = 'https://tinfoilkit.com'
  s.license        = 'GPL-3.0-only'
  s.author         = 'Tinfoil Kit'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoFileSystem'
  # LiteRT-LM is built for Apple's own processors only, so the simulator builds for them alone
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
  s.user_target_xcconfig = { 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64' }
  # Apple Intelligence's model, on iOS 26 and later only: the app still opens on older iPhones
  s.weak_frameworks = 'FoundationModels'
  s.vendored_frameworks = 'Frameworks/CLiteRTLM.xcframework'
  # zstd's decoder, in C, for the books' clusters (see Clusters in Books.swift), and directions (roads.c), which reads
  # the region's road data with the system's zlib
  s.source_files = '*.{swift,h,c}'
  s.libraries = 'z'
end
