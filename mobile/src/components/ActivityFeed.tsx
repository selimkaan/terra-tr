import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  FlatList,
  ActivityIndicator,
  Modal,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { notificationsApi, Notification } from "../services/api";
import * as C from "../theme/colors";

interface Props {
  visible: boolean;
  onClose: () => void;
}

export default function ActivityFeed({ visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!visible) return;
    setLoading(true);
    Promise.all([
      notificationsApi.list(30),
      notificationsApi.unreadCount(),
    ])
      .then(([notifRes, countRes]) => {
        setNotifications(notifRes.notifications);
        setUnreadCount(countRes.count);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [visible]);

  const handleMarkAllRead = () => {
    notificationsApi
      .markAllRead()
      .then(() => {
        setUnreadCount(0);
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      })
      .catch(() => {});
  };

  const actionEmoji = (type: string) => {
    switch (type) {
      case "base_captured":  return "🏴";
      case "base_lost":      return "💀";
      case "revenge":        return "⚔️";
      case "bounty_claimed": return "🎯";
      case "title_earned":   return "🏅";
      case "lucky_base":     return "⭐";
      case "koth_alert":     return "👑";
      case "season_award":   return "🏆";
      case "team_invite":    return "🤝";
      case "friend_request": return "👋";
      default:               return "📢";
    }
  };

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "now";
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    const days = Math.floor(hrs / 24);
    return `${days}d`;
  };

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
        <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      <View style={styles.header}>
        <Text style={styles.title}>Activity</Text>
        <View style={styles.headerRight}>
          {unreadCount > 0 && (
            <Pressable onPress={handleMarkAllRead} hitSlop={8}>
              <Text style={styles.markRead}>Mark all read</Text>
            </Pressable>
          )}
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={C.TEXT_SECONDARY} style={{ marginTop: 24 }} />
      ) : notifications.length === 0 ? (
        <Text style={styles.empty}>
          No activity yet — capture a base to get started!
        </Text>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={(n) => n.id}
          style={{ maxHeight: 400 }}
          renderItem={({ item }) => (
            <View style={[styles.row, !item.read && styles.rowUnread]}>
              <Text style={styles.emoji}>{actionEmoji(item.type)}</Text>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text style={styles.rowBody} numberOfLines={2}>
                  {item.body}
                </Text>
              </View>
              <Text style={styles.rowTime}>{timeAgo(item.created_at)}</Text>
            </View>
          )}
        />
      )}
    </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  sheet: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: C.BG_ELEVATED,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: "70%",
  },
  closeBtn: { position: "absolute", top: 16, right: 16, zIndex: 1 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
    paddingRight: 24,
  },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 16 },
  title: { color: C.TEXT_PRIMARY, fontSize: 18, fontWeight: "700" },
  close: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  markRead: { color: C.BRAND_GREEN, fontSize: 13, fontWeight: "600" },
  empty: {
    color: C.NEUTRAL,
    textAlign: "center",
    paddingVertical: 24,
    fontSize: 14,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#222",
    gap: 10,
  },
  rowUnread: {
    backgroundColor: C.BG_CARD,
    marginHorizontal: -4,
    paddingHorizontal: 4,
    borderRadius: 8,
  },
  emoji: { fontSize: 20, marginTop: 2 },
  rowContent: { flex: 1 },
  rowTitle: {
    color: C.TEXT_PRIMARY,
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 2,
  },
  rowBody: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 18 },
  rowTime: { color: C.NEUTRAL, fontSize: 12, marginTop: 2 },
});
