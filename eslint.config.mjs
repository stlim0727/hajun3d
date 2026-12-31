import sonarjs from 'eslint-plugin-sonarjs';

const STRICT_MODULAR_FILES = [
  'web/js/aircraft_registry.js',
  'web/js/domain_events.js',
  'web/js/flight_dynamics.js',
  'web/js/spawn_resolver.js',
  'web/js/command_bus.js',
  'web/js/flight_session_state.js',
  'web/js/physics_timing.js',
  'web/js/audio_nodes.js',
  'web/js/ground_surface.js',
  'web/js/floating_origin.js',
  'web/js/route_model.js',
  'web/js/terrain_provider.js',
  'web/js/geodesy.js',
  'web/js/helicopter_synth.js',
];

export default [
  {
    ignores: [
      'node_modules/**',
      'flutter_app/**',
      'web/js/*_bundle.js',
      'web/glb_bundle.js',
      'web/js/build_info.js',
    ],
  },
  {
    files: ['web/js/*.js', 'web/game.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
    },
    plugins: {
      sonarjs,
    },
    rules: {
      complexity: ['warn', 20],
      'max-depth': ['warn', 5],
      'sonarjs/cognitive-complexity': ['warn', 25],
      'sonarjs/no-duplicated-branches': 'warn',
      'sonarjs/no-identical-functions': 'warn',
    },
  },
  {
    files: STRICT_MODULAR_FILES,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
    },
    plugins: {
      sonarjs,
    },
    rules: {
      complexity: ['error', 15],
      'max-depth': ['error', 4],
      'max-params': ['error', 5],
      'max-lines-per-function': ['error', { max: 90, skipBlankLines: true, skipComments: true }],
      'sonarjs/cognitive-complexity': ['error', 18],
      'sonarjs/no-duplicated-branches': 'error',
      'sonarjs/no-identical-functions': 'error',
    },
  },
];
