import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { IconButton } from "react-native-paper";
import AddMemberScreen from "../add/AddMemberScreen";
import MemberDetailsScreen from "../details/MemberDetailsScreen";
import SearchNavbar from "../../../components/headers/SearchNavbar";
import type { MemberFormValues } from "../../../components/forms/MemberForm";
import MemberListCard from "../../../components/cards/MemberListCard";
import type { Member } from "../../../models/Member";
import { useSubscribersViewModel } from "../../../viewmodels/useSubscribersViewModel";
import { palette, themedStyles } from '../../../utils/theme';

type SubscribersScreenProps = {
  onBack: () => void;
};

export default function SubscribersScreen({ onBack }: SubscribersScreenProps) {
  const {
    members,
    query,
    setQuery,
    loading,
    error,
    editingMember,
    startEditing,
    cancelEditing,
    submitMember,
    removeMember,
  } = useSubscribersViewModel();
  const [isAdding, setIsAdding] = useState(false);
  const [viewingMember, setViewingMember] = useState<Member | null>(null);

  const closeForm = () => {
    setIsAdding(false);
    cancelEditing();
  };

  const handleSubmit = async (values: MemberFormValues) => {
    await submitMember(values);
    setIsAdding(false);
  };

  if (isAdding || editingMember) {
    return (
      <AddMemberScreen
        editingMember={editingMember}
        onSubmit={handleSubmit}
        onCancel={closeForm}
      />
    );
  }

  if (viewingMember) {
    return (
      <MemberDetailsScreen
        member={viewingMember}
        onBack={() => setViewingMember(null)}
        onEdit={() => {
          setViewingMember(null);
          startEditing(viewingMember);
        }}
        onDelete={() => {
          removeMember(viewingMember);
          setViewingMember(null);
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <SearchNavbar
        title="Subscribers"
        onBack={onBack}
        onAddPress={() => setIsAdding(true)}
        searchPlaceholder="Search members"
        query={query}
        onQueryChange={setQuery}
      />
      <View style={styles.content}>
        <View style={styles.listWrapper}>
          <MemberListCard
            title="Subscribers"
            members={members}
            query={query}
            onQueryChange={setQuery}
            loading={loading}
            error={error}
            showSearchBar={false}
            onItemPress={(member) => setViewingMember(member)}
            renderRight={() => (
              <IconButton icon="chevron-right" size={22} iconColor={palette.iconMuted} style={styles.chevron} />
            )}
          />
        </View>
      </View>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: palette.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: 32,
    paddingTop: 24,
    gap: 12,
  },
  listWrapper: {
    width: "100%",
    flex: 1,
  },
  chevron: {
    margin: 0,
  },
}));
