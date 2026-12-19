import { ScrollView, View, Text } from "react-native";
import { useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import type {
  ViewScope,
  ViewIdentity,
  ViewSelection,
} from "@getpaseo/plugin/otto/architectural-views";
import { useViewContent } from "./data";
import { ArchitecturalViewer } from "./viewer";
import { styles } from "./styles";
interface ViewPreviewProps {
  scope: ViewScope;
  identity: ViewIdentity;
  selection: ViewSelection;
  revision: string;
  active: boolean;
}
/** The header scrolls independently of the guest. Collapsible rows supply
 * their own standard inset, shared by the heading and the renderer below. */
export function ViewDetailShell({
  heading,
  children,
  testID,
  ...props
}: ViewPreviewProps & { heading: ReactNode; children: ReactNode; testID?: string }) {
  return (
    <View style={styles.page} testID={testID}>
      <ScrollView style={styles.detailHeader} testID="architectural-view-header">
        <View
          style={[styles.detailInset, styles.detailHeading]}
          testID="architectural-view-heading"
        >
          {heading}
        </View>
        {children}
      </ScrollView>
      <View style={[styles.page, styles.detailInset]} testID="architectural-view-renderer">
        {/* Hiding must unmount the HTML query observer to release the transfer and cache. */}
        {props.active ? <ActiveViewPreview {...props} /> : null}
      </View>
    </View>
  );
}
function ActiveViewPreview({ scope, identity, selection, revision, active }: ViewPreviewProps) {
  const content = useViewContent(scope, identity, selection, revision, active);
  const refresh = useCallback(() => {
    void content.refetch();
  }, [content]);
  if (content.error)
    return (
      <View style={styles.detailMessage}>
        <Alert variant="error" description={content.error.message} />
        <Button variant="outline" onPress={refresh} disabled={!active || content.isFetching}>
          Render current View
        </Button>
      </View>
    );
  if (!content.data)
    return (
      <View style={styles.detailMessage}>
        <Text style={styles.muted}>Rendering View...</Text>
      </View>
    );
  return <ArchitecturalViewer key={revision} html={content.data} active={active} />;
}
