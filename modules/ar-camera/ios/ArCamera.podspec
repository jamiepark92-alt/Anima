Pod::Spec.new do |s|
  s.name           = 'ArCamera'
  s.version        = '1.0.0'
  s.summary        = 'AR camera for Anima: world-tracked effects drawn over the live camera.'
  s.description    = 'Local Expo module wrapping ARKit world tracking and a RealityKit view.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ARKit', 'RealityKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
