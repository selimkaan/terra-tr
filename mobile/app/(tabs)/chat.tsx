/**
 * Team chat screen — last 50 messages, 7-day retention.
 * Subscribed to Supabase Realtime for live updates.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput,
  Pressable, KeyboardAvoidingView, Platform, Alert, RefreshControl
} from "react-native";
import { chatApi, ChatMessage } from "../../src/services/api";
import { useGameStore } from "../../src/store/useGameStore";
import { supabase } from "../../src/services/supabase";

export default function ChatScreen() {
  const player = useGameStore((s) => s.player);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<FlatList>(null);

  const fetchMessages = useCallback(async () => {
    if (!player?.team_id) return;
    const r = await chatApi.getMessages(player.team_id);
    setMessages(r.messages);
  }, [player?.team_id]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchMessages().catch(() => {});
    setRefreshing(false);
  }, [fetchMessages]);

  useEffect(() => {
    if (!player?.team_id) return;

    chatApi.getMessages(player.team_id).then((r) => {
      setMessages(r.messages);
    });

    // Subscribe to realtime inserts
    const channel = supabase
      .channel(`chat:${player.team_id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "team_chat_messages",
          filter: `team_id=eq.${player.team_id}`,
        },
        (payload) => {
          const msg = payload.new as ChatMessage;
          // Realtime CDC doesn't include the joined players(username),
          // so inject it for the current user or mark for display.
          if (!msg.players && msg.player_id === player?.id) {
            msg.players = { username: player.username ?? "You" };
          }
          setMessages((prev) => [...prev, msg]);
          listRef.current?.scrollToEnd({ animated: true });
        }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [player?.team_id]);

  const send = async () => {
    if (!draft.trim() || !player?.team_id) return;
    const text = draft.trim();
    try {
      setDraft("");
      await chatApi.send(player.team_id, text);
    } catch (e: any) {
      setDraft(text); // restore draft on failure
      Alert.alert("Send failed", e.message ?? "Check your connection and try again.");
    }
  };

  if (!player?.team_id) {
    return (
      <View style={styles.container}>
        <Text style={styles.empty}>Join a team to access team chat.</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={80}
    >
      <Text style={styles.title}>Team Chat</Text>

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#00E676" />}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        renderItem={({ item: m }) => (
          <View
            style={[
              styles.bubble,
              m.type === "system" && styles.systemBubble,
              m.player_id === player.id && styles.ownBubble,
            ]}
            accessibilityLabel={
              m.type === "system"
                ? `System: ${m.body}`
                : `${m.player_id === player.id ? "You" : m.players?.username ?? "Unknown"}: ${m.body}`
            }
            accessibilityRole="text"
          >
            {m.type !== "system" && m.player_id !== player.id && (
              <Text style={styles.sender}>{m.players?.username ?? "?"}</Text>
            )}
            <Text style={[
              styles.msgText,
              m.type === "system" && styles.systemText,
            ]}>{m.body}</Text>
          </View>
        )}
      />

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Message your team..."
          placeholderTextColor="#555"
          returnKeyType="send"
          onSubmitEditing={send}
          maxLength={500}
        />
        <Pressable style={styles.sendBtn} onPress={send} accessibilityLabel="Send message" accessibilityRole="button">
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D" },
  title: { color: "#FFF", fontSize: 20, fontWeight: "700", padding: 20, paddingTop: 56 },
  bubble: {
    backgroundColor: "#1A1A1A",
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    maxWidth: "80%",
    alignSelf: "flex-start",
  },
  ownBubble: {
    backgroundColor: "#1A2A1A",
    alignSelf: "flex-end",
  },
  systemBubble: {
    backgroundColor: "transparent",
    alignSelf: "center",
    maxWidth: "100%",
  },
  sender: { color: "#4CAF50", fontSize: 12, fontWeight: "600", marginBottom: 2 },
  msgText: { color: "#FFF", fontSize: 15, lineHeight: 20 },
  systemText: { color: "#666", fontSize: 13, textAlign: "center" },
  inputRow: {
    flexDirection: "row",
    padding: 12,
    paddingBottom: 24,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: "#1A1A1A",
  },
  input: {
    flex: 1,
    backgroundColor: "#1A1A1A",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: "#FFF",
    fontSize: 15,
  },
  sendBtn: {
    backgroundColor: "#4CAF50",
    borderRadius: 20,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  sendText: { color: "#FFF", fontWeight: "700" },
  empty: { color: "#555", textAlign: "center", marginTop: 80, fontSize: 15 },
});
