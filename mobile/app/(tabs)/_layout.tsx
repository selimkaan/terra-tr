import { Tabs } from "expo-router";
import { Text } from "react-native";

function TabIcon({ label, active }: { label: string; active: boolean }) {
  return <Text style={{ color: active ? "#4CAF50" : "#666", fontSize: 20 }}>{label}</Text>;
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: "#0D0D0D",
          borderTopColor: "#1A1A1A",
          height: 80,
          paddingBottom: 12,
        },
        tabBarActiveTintColor: "#4CAF50",
        tabBarInactiveTintColor: "#666",
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Map",
          tabBarIcon: ({ focused }) => <TabIcon label="🗺" active={focused} />,
        }}
      />
      <Tabs.Screen
        name="team"
        options={{
          title: "Team",
          tabBarIcon: ({ focused }) => <TabIcon label="⚔️" active={focused} />,
        }}
      />
      <Tabs.Screen
        name="leaderboard"
        options={{
          title: "Board",
          tabBarIcon: ({ focused }) => <TabIcon label="🏆" active={focused} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: "Chat",
          tabBarIcon: ({ focused }) => <TabIcon label="💬" active={focused} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ focused }) => <TabIcon label="👤" active={focused} />,
        }}
      />
    </Tabs>
  );
}
