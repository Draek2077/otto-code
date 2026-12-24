import type { Board } from "@getpaseo/plugin/otto/kanban";
import Columns3 from "lucide-react-native/icons/columns-3";
import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ExternalLink } from "@/components/ui/external-link";
import { PressRow } from "@/components/ui/press-row";
import { FlatList, ScrollView } from "@/components/ui/scroll-view";
import { StatusBadge } from "@/components/ui/status-badge";
import { FeatureEmptyState, FeatureScopeSelect, featureBrowserStyles } from "../ui/feature-browser";

type Card = Board["cards"][number];
type SelectCard = (id: string) => void;

function BoardCard({ card, onSelectCard }: { card: Card; onSelectCard: SelectCard }) {
  const [hovered, setHovered] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const enter = useCallback(() => setHovered(true), []);
  const leave = useCallback(() => setHovered(false), []);
  const select = useCallback(() => onSelectCard(card.id), [card.id, onSelectCard]);
  const onLinkError = useCallback(() => setLinkFailed(true), []);
  const link = useMemo(
    () =>
      card.url ? (
        <View style={styles.link} pointerEvents="box-none">
          <ExternalLink
            href={card.url}
            accessibilityLabel={`Open ${card.title} in its provider`}
            tooltip="Open in provider"
            onError={onLinkError}
          />
        </View>
      ) : null,
    [card.title, card.url, onLinkError],
  );
  return (
    <PressRow
      testID={`kanban-card-${card.id}`}
      accessibilityRole="button"
      accessibilityLabel="View card"
      accessibilityHint={card.title}
      onPress={select}
      onPointerEnter={enter}
      onPointerLeave={leave}
      style={[styles.card, hovered && styles.hovered]}
      contentStyle={styles.cardBody}
      highlightStyle={styles.pressed}
      actions={link}
    >
      <Text style={[styles.title, card.url ? styles.linkedTitle : null]} numberOfLines={3}>
        {card.title}
      </Text>
      {card.description ? (
        <Text style={styles.detail} numberOfLines={3}>
          {card.description.slice(0, 180)}
        </Text>
      ) : null}
      {card.assignees.length > 0 ? (
        <Text style={styles.detail} numberOfLines={2}>
          {`Assigned to ${card.assignees.join(", ")}`}
        </Text>
      ) : null}
      {card.archived ? <StatusBadge label="Archived" size="xs" /> : null}
      {linkFailed ? (
        <Text accessibilityRole="alert" style={styles.error}>
          The provider link could not be opened.
        </Text>
      ) : null}
    </PressRow>
  );
}

function cardKey(card: Card) {
  return card.id;
}

function EmptyColumn() {
  return <Text style={styles.empty}>No cards in this column.</Text>;
}

function CardList({ cards, onSelectCard }: { cards: Card[]; onSelectCard: SelectCard }) {
  const renderCard = useCallback(
    ({ item }: { item: Card }) => <BoardCard card={item} onSelectCard={onSelectCard} />,
    [onSelectCard],
  );
  return (
    <FlatList
      style={featureBrowserStyles.list}
      contentContainerStyle={styles.cards}
      data={cards}
      keyExtractor={cardKey}
      renderItem={renderCard}
      ListEmptyComponent={EmptyColumn}
    />
  );
}

function collectColumns(board: Board) {
  const byId = new Map<string, Card[]>();
  const lanes = board.columns.map((column) => {
    const cards: Card[] = [];
    byId.set(column.id, cards);
    return { column, cards };
  });
  for (const card of board.cards) byId.get(card.columnId)?.push(card);
  return lanes;
}

export function KanbanBoard({
  board,
  compact,
  columnId,
  onColumnChange,
  onSelectCard,
}: {
  board: Board;
  compact: boolean;
  columnId: string;
  onColumnChange(id: string): void;
  onSelectCard: SelectCard;
}) {
  const lanes = useMemo(() => collectColumns(board), [board]);
  const choices = useMemo(
    () => board.columns.map((column) => ({ value: column.id, label: column.title })),
    [board.columns],
  );
  const selected = lanes.find(({ column }) => column.id === columnId) ?? lanes[0];
  if (!selected) {
    return (
      <FeatureEmptyState
        icon={Columns3}
        title="This board has no columns."
        description="Add a column in the provider, then refresh the board."
      />
    );
  }
  if (compact) {
    const count = selected.cards.length;
    return (
      <View style={featureBrowserStyles.fill}>
        <View style={styles.heading}>
          <FeatureScopeSelect
            label="Column"
            value={selected.column.id}
            options={choices}
            onChange={onColumnChange}
          />
          <Text style={styles.detail}>{count === 1 ? "1 card" : `${count} cards`}</Text>
        </View>
        <CardList key={selected.column.id} cards={selected.cards} onSelectCard={onSelectCard} />
      </View>
    );
  }
  return (
    <ScrollView horizontal style={featureBrowserStyles.fill} contentContainerStyle={styles.board}>
      {lanes.map(({ column, cards }) => (
        <View key={column.id} style={styles.lane}>
          <View style={styles.heading}>
            <Text accessibilityRole="header" numberOfLines={2} style={styles.columnName}>
              {column.title}
            </Text>
            <StatusBadge label={String(cards.length)} size="xs" />
          </View>
          <CardList cards={cards} onSelectCard={onSelectCard} />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create((theme) => ({
  board: { flexGrow: 1, padding: theme.spacing[3], gap: theme.spacing[3] },
  lane: {
    flexGrow: 1,
    width: 280,
    maxWidth: 360,
    minHeight: 0,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface1,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[1],
  },
  columnName: {
    flexShrink: 1,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  cards: { padding: theme.spacing[2], gap: theme.spacing[2], paddingBottom: theme.spacing[4] },
  card: {
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    overflow: "hidden",
  },
  cardBody: { flexDirection: "column", alignItems: "flex-start", gap: theme.spacing[1.5] },
  hovered: { backgroundColor: theme.colors.surfaceHover, borderColor: theme.colors.borderAccent },
  pressed: { backgroundColor: theme.colors.surfaceSelected },
  title: {
    width: "100%",
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: Math.round(theme.fontSize.base * 1.4),
  },
  linkedTitle: { paddingRight: theme.spacing[6] },
  link: {
    position: "absolute",
    top: theme.spacing[1],
    right: theme.spacing[1],
    padding: theme.spacing[2],
  },
  detail: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.5),
  },
  error: { color: theme.colors.statusDanger, fontSize: theme.fontSize.sm },
  empty: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    padding: theme.spacing[2],
  },
}));
