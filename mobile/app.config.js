// Terra app config.
// APP_ENV seçer hangi uygulamanın derleneceğini:
//   - APP_ENV=turkiye  -> "Terra.tr" (ayrı bundle id, ayrı EAS projesi, varsayılan şehir İstanbul)
//   - diğer her değer  -> orijinal "Terra" (değişmedi)
// Değerler EAS build profilinin `env` alanından veya EAS ortam değişkenlerinden gelir.

const APP_ENV = process.env.APP_ENV || "production";
const IS_TR = APP_ENV === "turkiye";

const variant = IS_TR
  ? {
      name: "Terra.tr",
      slug: process.env.EAS_SLUG || "terra-tr",
      scheme: "terratr",
      bundleIdentifier: process.env.IOS_BUNDLE_ID || "com.terra.game.tr",
      androidPackage: process.env.ANDROID_PACKAGE || "com.terra.game.tr",
      easProjectId: process.env.EAS_PROJECT_ID,
      defaultCityId: process.env.EXPO_PUBLIC_DEFAULT_CITY_ID || "istanbul-tr",
      locationText:
        "Terra.tr, yakınındaki üsleri haritada göstermek için konumunu kullanır.",
    }
  : {
      name: "Terra",
      slug: "terra",
      scheme: "terra",
      bundleIdentifier: "com.terra.game",
      androidPackage: "com.terra.game",
      easProjectId: "a7b91442-c7ee-436d-81c0-766b8ebfe305",
      defaultCityId: process.env.EXPO_PUBLIC_DEFAULT_CITY_ID || "palo-alto-ca",
      locationText: "Terra uses your location to show nearby bases on the map.",
    };

export default {
  expo: {
    name: variant.name,
    slug: variant.slug,
    scheme: variant.scheme,
    version: "1.0.0",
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
      bundleIdentifier: variant.bundleIdentifier,
      infoPlist: {
        NSLocationWhenInUseUsageDescription: variant.locationText,
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#0D0D0D",
      },
      package: variant.androidPackage,
      permissions: [
        "ACCESS_COARSE_LOCATION",
        "ACCESS_FINE_LOCATION",
        "VIBRATE",
      ],
    },
    plugins: [
      [
        "expo-location",
        {
          locationWhenInUsePermission: variant.locationText,
          isIosBackgroundLocationEnabled: false,
          isAndroidBackgroundLocationEnabled: false,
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
      [
        "expo-build-properties",
        {
          ios: {
            privacyManifestPath: "./ios/PrivacyInfo.xcprivacy",
          },
        },
      ],
    ],
    extra: {
      appEnv: APP_ENV,
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      apiUrl: process.env.EXPO_PUBLIC_API_URL,
      mapboxToken: process.env.EXPO_PUBLIC_MAPBOX_TOKEN,
      defaultCityId: variant.defaultCityId,
      eas: variant.easProjectId ? { projectId: variant.easProjectId } : {},
    },
  },
};
