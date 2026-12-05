import * as THREE from 'three';

export function collectModelResources( models: readonly THREE.Object3D[] ) {

	const geometries = new Set<THREE.BufferGeometry>();
	const materials = new Set<THREE.Material>();
	const skeletons = new Set<THREE.Skeleton>();
	for ( const model of models ) model.traverse( ( node ) => {

		if ( node instanceof THREE.SkinnedMesh ) skeletons.add( node.skeleton );
		if ( ! ( node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line ) ) return;
		geometries.add( node.geometry );
		for ( const material of Array.isArray( node.material ) ? node.material : [ node.material ] ) materials.add( material );

	} );

	const textures = new Set<THREE.Texture>();
	for ( const material of materials ) {

		for ( const value of Object.values( material ) ) if ( value instanceof THREE.Texture ) textures.add( value );

	}
	return { geometries, materials, skeletons, textures };

}

export function disposeModels( ...models: THREE.Object3D[] ) {

	const { geometries, materials, skeletons, textures } = collectModelResources( models );
	for ( const model of models ) model.removeFromParent();

	const bitmaps = new Set<ImageBitmap>();
	for ( const texture of textures ) {

		if ( typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap ) bitmaps.add( texture.image );
		texture.dispose();

	}
	for ( const bitmap of bitmaps ) bitmap.close();
	for ( const geometry of geometries ) geometry.dispose();
	for ( const material of materials ) material.dispose();
	for ( const skeleton of skeletons ) skeleton.dispose();

}
