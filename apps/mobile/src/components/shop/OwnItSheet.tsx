import type { Category, GarmentDetailDto, LinkToWardrobeRequest, ProductSummaryDto } from '@dressit/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { errorMessage } from '@/api/client';
import { findWishlistItem, useAddToWishlist, useLinkToWardrobe, useWishlist, useWishlistOwned } from '@/api/hooks';
import { Button, ChipGroup, Sheet, Text, TextField } from '@/components/ui';
import { options } from '@/lib/vocab';
import { space } from '@/theme';

export interface OwnItSheetProps {
  visible: boolean;
  product: ProductSummaryDto;
  onClose: () => void;
  onOwned: (garment: GarmentDetailDto) => void;
  /** Wishlist item id when already known (wishlist screen). */
  wishlistItemId?: string | null;
}

/**
 * "Ya lo tengo": adds a product to the wardrobe ONLY after explicit confirmation.
 * - product in the wishlist → `POST /v1/wishlist/:id/owned`, which also takes it off the list
 * - other imported product → `POST /v1/imports/link/:id/to-wardrobe`
 * - other catalog product → wishlist item, created first → `POST /v1/wishlist/:id/owned`
 */
export function OwnItSheet({ visible, product, onClose, onOwned, wishlistItemId }: OwnItSheetProps) {
  const { t } = useTranslation('shop');
  const wishlist = useWishlist();
  const addToWishlist = useAddToWishlist();
  const owned = useWishlistOwned();
  const linkToWardrobe = useLinkToWardrobe(product.kind === 'imported' ? product.id : '');
  const [name, setName] = useState(product.title);
  const [brand, setBrand] = useState(product.brand ?? '');
  const [size, setSize] = useState('');
  const [category, setCategory] = useState<Category | null>(product.category);
  const [subcategory, setSubcategory] = useState<string | null>(product.subcategory);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setError(null);
      setName(product.title);
      setBrand(product.brand ?? '');
      setSize('');
      setCategory(product.category);
      setSubcategory(product.subcategory);
    }
  }, [visible, product.category, product.subcategory, product.title, product.brand]);

  const busy = addToWishlist.isPending || owned.isPending || linkToWardrobe.isPending;

  const confirm = async () => {
    setError(null);
    if (!subcategory) {
      setError(t('product.ownSubcategoryRequired'));
      return;
    }
    const body: LinkToWardrobeRequest = {
      size: size.trim() || null,
      overrides: { name: name.trim() || product.title, brand: brand.trim() || null, category: category ?? undefined, subcategory },
    };
    try {
      let garment: GarmentDetailDto;
      let itemId = wishlistItemId ?? findWishlistItem(wishlist.data, { kind: product.kind, id: product.id })?.id ?? null;
      if (product.kind === 'imported' && !itemId) {
        garment = await linkToWardrobe.mutateAsync(body);
      } else {
        if (!itemId) itemId = (await addToWishlist.mutateAsync({ product: { kind: product.kind, id: product.id } })).id;
        garment = await owned.mutateAsync({ id: itemId, ...body });
      }
      onOwned(garment);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const sizeOptions = product.sizes.map((s) => ({ id: s.label, label: s.label }));

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('product.ownConfirmTitle')}
      subtitle={t('product.ownConfirmBody')}
      testID="own-it-sheet"
      footer={<Button label={t('product.ownConfirm')} onPress={confirm} loading={busy} fullWidth testID="own-it-confirm" />}
    >
      <TextField label="Nombre" value={name} onChangeText={setName} maxLength={120} />
      <TextField label="Marca" value={brand} onChangeText={setBrand} maxLength={60} />
      {sizeOptions.length ? (
        <View style={{ gap: space.sm }}>
          <Text variant="smallStrong">{t('product.ownSize')}</Text>
          <ChipGroup options={sizeOptions} value={size || null} onChange={(v) => setSize((v as string) ?? '')} testIDPrefix="own-size" />
        </View>
      ) : (
        <TextField label={t('product.ownSize')} value={size} onChangeText={setSize} autoCapitalize="characters" testID="own-size-input" />
      )}
      <View style={{ gap: space.sm }}>
        <Text variant="smallStrong">{t('product.ownSubcategory')}</Text>
        <ChipGroup
          options={options.categories}
          value={category}
          onChange={(v) => {
            setCategory((v as Category) ?? null);
            setSubcategory(null);
          }}
          scroll
          testIDPrefix="own-category"
        />
        {category ? (
          <ChipGroup options={options.subcategories(category)} value={subcategory} onChange={(v) => setSubcategory((v as string) ?? null)} testIDPrefix="own-subcategory" />
        ) : null}
      </View>
      {error ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}
