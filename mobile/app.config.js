export default {
  expo: {
    name: "Terra",
    slug: "terra",
    scheme: "terra",
    version: "0.1.0",
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "dark",
    splash: {
      image: "./assets/splash.png",
      resizeMode: "contain",
      backgroundColor: "#0D0D0D",
    },
    assetBundlePatterns: ["**/*"],
    ios: {
      supportsTablet: false,
      bundleIdentifier: "com.terra.game",
      infoPlist: {
        NSLocationAlwaysAndWhenInUseUsageDescription:
          "Terra uses your location to detect nearby bases and track movement during captures.",
        NSLocationWhenInUseUsageDescription:
          "Terra uses your location to show nearby bases on the map.",
        NSMotionUsageDescription:
          "Terra uses motion data to verify you're walking during capture challenges.",
        UIBackgroundModes: ["location", "fetch"],
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#0D0D0D",
      },
      package: "com.terra.game",
      permissions: [
        "ACCESS_COARSE_LOCATION",
        "ACCESS_FINE_LOCATION",
        "ACCESS_BACKGROUND_LOCATION",
        "ACTIVITY_RECOGNITION",
        "RECEIVE_BOOT_COMPLETED",
        "VIBRATE",
      ],
    },
    plugins: [
      [
        "expo-location",
        {
          locationAlwaysAndWhenInUsePermission:
            "Terra uses your location to detect nearby bases.",
          isIosBackgroundLocationEnabled: true,
          isAndroidBackgroundLocationEnabled: true,
        },
      ],
      [
        "@rnmapbox/maps",
        {
          RNMapboxMapsDownloadToken: process.env.MAPBOX_DOWNLOAD_TOKEN,
        },
      ],
      "expo-router",
      "expo-notifications",
      "expo-dev-client",
    ],
    extra: {
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      apiUrl: process.env.EXPO_PUBLIC_API_URL,
      mapboxToken: process.env.EXPO_PUBLIC_MAPBOX_TOKEN,
      eas: {
        projectId: "a7b91442-c7ee-436d-81c0-766b8ebfe305",
      },
    },
  },
};
