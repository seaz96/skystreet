import * as THREE from 'three';
import { AvatarModel, disposeModel } from './model.ts';

export const MAX_AVATAR_BYTES = 32 * 1024 * 1024;

// Validate before GLTFLoader allocates buffers or requests any resources.
export function validateGlb( data: ArrayBuffer ) {

	if ( data.byteLength > MAX_AVATAR_BYTES ) throw new Error( 'Максимальный размер модели — 32 МБ.' );
	if ( data.byteLength < 20 ) throw new Error( 'Файл не является GLB 2.0.' );
	const view = new DataView( data );
	if ( view.getUint32( 0, true ) !== 0x46546c67 || view.getUint32( 4, true ) !== 2 || view.getUint32( 8, true ) !== data.byteLength ||
		view.getUint32( 16, true ) !== 0x4e4f534a ) throw new Error( 'Файл не является GLB 2.0.' );
	const length = view.getUint32( 12, true );
	if ( length > data.byteLength - 20 || length % 4 !== 0 ) throw new Error( 'Повреждён заголовок GLB.' );
	const json = JSON.parse( new TextDecoder().decode( new Uint8Array( data, 20, length ) ) );
	for ( const resource of [ ...( json.buffers || [] ), ...( json.images || [] ) ] ) {

		if ( resource.uri && ! /^data:/.test( resource.uri ) ) throw new Error( 'Текстуры и буферы должны быть встроены в GLB. Внешние файлы не поддерживаются.' );

	}
	if ( ( json.nodes?.length || 0 ) > 512 || ( json.skins || [] ).some( ( skin: { joints: unknown[] } ) => skin.joints.length > 256 ) ) {

		throw new Error( 'Слишком сложный скелет: максимум 512 узлов и 256 костей на skin.' );

	}
	// Declared accessor sizes are independent of compressed file size.
	const costs = ( json.meshes || [] ).map( ( mesh: { primitives?: { attributes?: { POSITION?: number }; indices?: number }[] } ) => {

		let vertices = 0, triangles = 0, parts = 0;
		for ( const primitive of mesh.primitives || [] ) {

			const count = json.accessors?.[ primitive.attributes?.POSITION ?? - 1 ]?.count || 0;
			vertices += count;
			triangles += ( json.accessors?.[ primitive.indices ?? - 1 ]?.count || count ) / 3;
			parts ++;

		}
		return { vertices, triangles, parts };

	} );
	let vertices = 0, triangles = 0, parts = 0;
	// Count instances too: repeated nodes still cost draw calls and skinning work.
	const instances = ( json.nodes || [] ).filter( ( node: { mesh?: number } ) => node.mesh !== undefined );
	for ( const cost of instances.length ? instances.map( ( node: { mesh: number } ) => costs[ node.mesh ] ) : costs ) {

		if ( ! cost ) continue;
		vertices += cost.vertices; triangles += cost.triangles; parts += cost.parts;

	}
	if ( vertices > 250_000 || triangles > 150_000 || parts > 64 ) throw new Error( 'Модель слишком тяжёлая: максимум 250 000 вершин, 150 000 треугольников и 64 части.' );
	return json;

}

export async function loadAvatar( blob: Blob, eyeHeight: number ) {

	if ( blob.size > MAX_AVATAR_BYTES ) throw new Error( 'Максимальный размер модели — 32 МБ.' );
	const data = await blob.arrayBuffer();
	validateGlb( data );
	const { GLTFLoader } = await import( 'three/addons/loaders/GLTFLoader.js' );
	const manager = new THREE.LoadingManager();
	manager.setURLModifier( ( url ) => {

		if ( ! /^(blob:|data:)/.test( url ) ) throw new Error( 'Внешние ресурсы GLB не поддерживаются.' );
		return url;

	} );
	const gltf = await new GLTFLoader( manager ).parseAsync( data, '' );
	try {

		const textures = new Set<THREE.Texture>();
		gltf.scene.traverse( ( node ) => {

			if ( ! ( node instanceof THREE.Mesh ) ) return;
			for ( const material of Array.isArray( node.material ) ? node.material : [ node.material ] ) {

				for ( const value of Object.values( material ) ) if ( value instanceof THREE.Texture ) textures.add( value );

			}

		} );
		let pixels = 0;
		for ( const texture of textures ) {

			const image = texture.image as { width?: number; height?: number } | undefined;
			const width = image?.width || 0, height = image?.height || 0;
			pixels += width * height;
			if ( Math.max( width, height ) > 4096 || pixels > 32 * 1024 * 1024 ) throw new Error( 'Слишком большие текстуры: максимум 4096 × 4096 и 32 млн пикселей суммарно.' );

		}
		// Imported cameras and lights are not part of the player's appearance.
		const unwanted: THREE.Object3D[] = [];
		gltf.scene.traverse( ( node ) => { if ( node instanceof THREE.Camera || node instanceof THREE.Light ) unwanted.push( node ); } );
		for ( const node of unwanted ) node.removeFromParent();
		return new AvatarModel( gltf.scene, eyeHeight );

	} catch ( error ) {

		for ( const scene of gltf.scenes ) disposeModel( scene );
		throw error;

	}

}
