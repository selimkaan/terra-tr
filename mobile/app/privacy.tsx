import { ScrollView, Text, StyleSheet, View, Pressable } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

export default function PrivacyPolicyScreen() {
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.back}>
          <Ionicons name="arrow-back" size={22} color="#4CAF50" />
        </Pressable>
        <Text style={styles.title}>Privacy Policy</Text>
      </View>

      <Text style={styles.updated}>Last updated: May 2026</Text>

      <Section title="Overview">
        Terra is a location-based game. To play, the app requires access to your device's
        GPS. This policy explains what data we collect, how we use it, and your rights.
      </Section>

      <Section title="Data We Collect">
        <BulletItem label="Location">
          Your device's GPS coordinates while the app is open and in the
          foreground to detect when you are near a game base. Terra does not
          track your location in the background. Location is used solely for
          gameplay and is never sold to third parties.
        </BulletItem>
        <BulletItem label="Username">
          If you create an account, you choose a username that is visible to other
          players in your city. No real name, email, or phone number is required.
          You can play anonymously without creating an account.
        </BulletItem>
        <BulletItem label="Game activity">
          Captures, team membership, season points, and related gameplay events
          are stored to operate leaderboards and season history.
        </BulletItem>
        <BulletItem label="Push notification token">
          If you grant permission, your device's push token is stored to send
          in-game alerts (e.g. a base you own was captured). You can revoke this
          permission at any time in your device settings.
        </BulletItem>
      </Section>

      <Section title="How We Use Your Data">
        All collected data is used exclusively to operate the game. We do not use
        your data for advertising, profiling, or any purpose outside of Terra.
        Location data is processed in real time to determine proximity to bases and
        is not stored as a detailed movement history.
      </Section>

      <Section title="Third-Party Services">
        <BulletItem label="Supabase">
          Our database and authentication provider. User accounts and game data are
          stored on Supabase servers. See supabase.com/privacy.
        </BulletItem>
        <BulletItem label="Mapbox">
          Provides the map tiles displayed in the app. Mapbox may receive your
          approximate location to serve map tiles. See mapbox.com/legal/privacy.
        </BulletItem>
        <BulletItem label="Expo / EAS">
          Used to build and deliver the app. Push notifications are routed through
          Expo's notification service. See expo.dev/privacy.
        </BulletItem>
      </Section>

      <Section title="Data Retention">
        Your account data is retained for as long as your account is active. If you
        delete your account, all personally identifiable data is removed within 30
        days. Anonymous play sessions with no account are not linked to any
        persistent identity.
      </Section>

      <Section title="Your Rights">
        You may request deletion of your account and associated data at any time by
        contacting us. You can revoke location and notification permissions at any
        time in your device settings, though this will limit gameplay functionality.
      </Section>

      <Section title="Children">
        Terra is not directed at children under 13. We do not knowingly collect data
        from children under 13. If you believe a child has provided us data, please
        contact us so we can remove it.
      </Section>

      <Section title="Contact">
        For privacy questions or data deletion requests, contact us at:
        privacy@playaterra.app
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.body}>{children}</Text>
    </View>
  );
}

function BulletItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Text style={styles.bullet}>
      <Text style={styles.bulletLabel}>{label}: </Text>
      {children}
      {"\n"}
    </Text>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D" },
  content: { padding: 20, paddingBottom: 48 },
  header: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  back: { marginRight: 12, padding: 4 },
  title: { color: "#FFF", fontSize: 22, fontWeight: "700" },
  updated: { color: "#666", fontSize: 13, marginBottom: 24 },
  section: { marginBottom: 24 },
  sectionTitle: { color: "#4CAF50", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  body: { color: "#CCC", fontSize: 14, lineHeight: 22 },
  bullet: { color: "#CCC", fontSize: 14, lineHeight: 22 },
  bulletLabel: { color: "#FFF", fontWeight: "700" },
});
