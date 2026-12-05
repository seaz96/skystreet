import * as THREE from 'three';
import { AvatarModel } from './model.ts';
import { disposeModels } from './resources.ts';

interface GlbMetadata {
	buffers?: { uri?: string }[];
	images?: { uri?: string }[];
}

function readMetadata( data: ArrayBuffer ): GlbMetadata {

	const jsonStart = 20;
	if ( data.byteLength < jsonStart ) throw new Error( 'Файл не является GLB 2.0.' );
	const view = new DataView( data );
	const magic = view.getUint32( 0, true );
	const version = view.getUint32( 4, true );
	const fileLength = view.getUint32( 8, true );
	const jsonLength = view.getUint32( 12, true );
	const chunkType = view.getUint32( 16, true );
	if ( magic !== 0x46546c67 || version !== 2 || fileLength !== data.byteLength || chunkType !== 0x4e4f534a ) {

		throw new Error( 'Файл не является GLB 2.0.' );

	}
	if ( jsonLength > data.byteLength - jsonStart || jsonLength % 4 !== 0 ) throw new Error( 'Повреждён заголовок GLB.' );
	let json: unknown;
	try {

		json = JSON.parse( new TextDecoder().decode( new Uint8Array( data, jsonStart, jsonLength ) ) );

	} catch ( error ) {

		throw new Error( 'Повреждены метаданные GLB.', { cause: error } );

	}
	if ( ! json || typeof json !== 'object' || Array.isArray( json ) ) throw new Error( 'Повреждены метаданные GLB.' );
	return json as GlbMetadata;

}

export function validateGlb( data: ArrayBuffer ) {

	const { buffers = [], images = [] } = readMetadata( data );
	for ( const { uri } of [ ...buffers, ...images ] ) {

		if ( uri && ! uri.startsWith( 'data:' ) ) throw new Error( 'Текстуры и буферы должны быть встроены в GLB. Внешние файлы не поддерживаются.' );

	}

}

export async function loadAvatar( blob: Blob, eyeHeight: number ) {

	const data = await blob.arrayBuffer();
	validateGlb( data );
	const { GLTFLoader } = await import( 'three/addons/loaders/GLTFLoader.js' );
	const manager = new THREE.LoadingManager();
	manager.setURLModifier( ( url ) => {

		if ( ! /^(blob:|data:)/.test( url ) ) throw new Error( 'Внешние ресурсы GLB не поддерживаются.' );
		return url;

	} );
	const { scene, scenes } = await new GLTFLoader( manager ).parseAsync( data, '' );
	try {

		// Keep descendants attached to their original transforms.
		scene.traverse( ( node ) => {

			if ( node instanceof THREE.Light ) node.layers.disableAll();

		} );
		return new AvatarModel( scene, eyeHeight );

	} catch ( error ) {

		disposeModels( ...scenes );
		throw error;

	}

}
