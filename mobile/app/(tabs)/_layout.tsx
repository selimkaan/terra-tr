import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as C from "../../src/theme/colors";

type IoniconsName = React.ComponentProps<typeof Ionicons>["name"];

function tabIcon(focused: string, unfocused: string) {
  return ({ focused, color }: { focused: boolean; color: string }) => (
    <Ionicons
      name={(focused ? focused : unfocused) as IoniconsName}
      size={24}
      color={color}
    />
  );
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: C.BG_PRIMARY,
          borderTopColor: C.BRAND_GREEN + "15",
          height: 80,
          paddingBottom: 12,
        },
        tabBarActiveTintColor: C.BRAND_GREEN,
        tabBarInactiveTintColor: C.TEXT_TERTIARY,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Map",
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? "map" : "map-outline"} size={24} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="team"
        options={{
          title: "Team",
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? "people" : "people-outline"} size={24} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="leaderboard"
        options={{
          title: "Rank",
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? "trophy" : "trophy-outline"} size={24} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: "Chat",
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? "chatbubble" : "chatbubble-outline"} size={24} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ focused, color }) => (
            <Ionicons name={focused ? "person" : "person-outline"} size={24} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
