{{flutter_js}}
{{flutter_build_config}}

// Use Chromium CanvasKit without blocking 4s on service-worker registration during initial boot.
_flutter.loader.load({
  config: {
    canvasKitVariant: 'chromium',
  },
  onEntrypointLoaded: async function (engineInitializer) {
    const appRunner = await engineInitializer.initializeEngine();
    await appRunner.runApp();
  },
});
