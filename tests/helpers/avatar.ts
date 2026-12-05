import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A self-contained, original low-poly humanoid. No downloaded or licensed assets.
export function makeHumanoid( subdivisions = 1 ) {

	const model = new THREE.Group(), bones: THREE.Bone[] = [];
	const bone = ( name: string, parent: THREE.Object3D, x: number, y: number, z = 0 ) => {

		const b = new THREE.Bone(); b.name = name; b.position.set( x, y, z ); parent.add( b ); bones.push( b ); return b;

	};
	const hips = bone( 'mixamorig:Hips', model, 0, 0.94 );
	const head = bone( 'mixamorig:Head', hips, 0, 0.62 );
	for ( const [ side, sign ] of [ [ 'Left', 1 ], [ 'Right', - 1 ] ] as const ) {

		const arm = bone( `mixamorig:${side}Arm`, hips, sign * 0.22, 0.45 );
		const forearm = bone( `mixamorig:${side}ForeArm`, arm, sign * 0.3, 0 );
		bone( `mixamorig:${side}Hand`, forearm, sign * 0.27, 0 );
		const thigh = bone( `mixamorig:${side}UpLeg`, hips, sign * 0.1, - 0.04 );
		const shin = bone( `mixamorig:${side}Leg`, thigh, 0, - 0.42 );
		bone( `mixamorig:${side}Foot`, shin, 0, - 0.42 );

	}
	model.updateMatrixWorld( true );
	const geometries = bones.map( ( b, i ) => {

		let size: number[], offset: number[];
		if ( b === hips ) { size = [ 0.36, 0.52, 0.2 ]; offset = [ 0, 0.22, 0 ]; }
		else if ( b === head ) { size = [ 0.22, 0.24, 0.22 ]; offset = [ 0, 0.08, 0.025 ]; }
		else if ( /Arm|ForeArm/.test( b.name ) ) { size = [ 0.27, 0.09, 0.09 ]; offset = [ b.name.includes( 'Left' ) ? 0.13 : - 0.13, 0, 0 ]; }
		else if ( /Hand/.test( b.name ) ) { size = [ 0.12, 0.07, 0.09 ]; offset = [ b.name.includes( 'Left' ) ? 0.04 : - 0.04, 0, 0 ]; }
		else if ( /Foot/.test( b.name ) ) { size = [ 0.12, 0.12, 0.25 ]; offset = [ 0, 0, 0.05 ]; }
		else { size = [ 0.13, 0.39, 0.13 ]; offset = [ 0, - 0.2, 0 ]; }
		const geo = new THREE.BoxGeometry( size[ 0 ], size[ 1 ], size[ 2 ], subdivisions, subdivisions, subdivisions );
		geo.translate( offset[ 0 ], offset[ 1 ], offset[ 2 ] ).applyMatrix4( b.matrixWorld );
		const count = geo.attributes.position.count;
		const joints = new Uint16Array( count * 4 ), weights = new Float32Array( count * 4 );
		for ( let v = 0; v < count; v ++ ) { joints[ v * 4 ] = i; weights[ v * 4 ] = 1; }
		geo.setAttribute( 'skinIndex', new THREE.Uint16BufferAttribute( joints, 4 ) );
		geo.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( weights, 4 ) );
		return geo;

	} );
	const mesh = new THREE.SkinnedMesh( mergeGeometries( geometries ), new THREE.MeshStandardMaterial( { color: 0x4ab4d8, roughness: 0.8 } ) );
	for ( const geometry of geometries ) geometry.dispose();
	model.add( mesh );
	mesh.bind( new THREE.Skeleton( bones ) );
	return model;

}

export function encodeGlb( json: unknown, binary = new Uint8Array() ) {

	const text = new TextEncoder().encode( JSON.stringify( json ) ), jsonLength = ( text.length + 3 ) & ~3;
	const binaryLength = ( binary.length + 3 ) & ~3;
	const data = new ArrayBuffer( 20 + jsonLength + ( binaryLength ? 8 + binaryLength : 0 ) ), view = new DataView( data );
	view.setUint32( 0, 0x46546c67, true ); view.setUint32( 4, 2, true ); view.setUint32( 8, data.byteLength, true );
	view.setUint32( 12, jsonLength, true ); view.setUint32( 16, 0x4e4f534a, true );
	new Uint8Array( data, 20, jsonLength ).fill( 32 ); new Uint8Array( data, 20, text.length ).set( text );
	if ( binaryLength ) {

		view.setUint32( 20 + jsonLength, binaryLength, true ); view.setUint32( 24 + jsonLength, 0x004e4942, true );
		new Uint8Array( data, 28 + jsonLength, binary.length ).set( binary );

	}
	return data;

}

export function humanoidGlb( subdivisions = 1 ) {

	const model = makeHumanoid( subdivisions ), mesh = model.children.find( ( n ) => n instanceof THREE.SkinnedMesh ) as THREE.SkinnedMesh;
	const bones = mesh.skeleton.bones;
	const chunks: Uint8Array[] = [], views: object[] = [], accessors: object[] = [];
	let length = 0;
	const attribute = ( array: ArrayBufferView, componentType: number, type: string, count: number, extra = {} ) => {

		views.push( { buffer: 0, byteOffset: length, byteLength: array.byteLength } );
		accessors.push( { bufferView: views.length - 1, componentType, type, count, ...extra } );
		const chunk = new Uint8Array( ( array.byteLength + 3 ) & ~3 );
		chunk.set( new Uint8Array( array.buffer, array.byteOffset, array.byteLength ) ); chunks.push( chunk ); length += chunk.length;
		return accessors.length - 1;

	};
	mesh.geometry.computeBoundingBox();
	const bounds = mesh.geometry.boundingBox!;
	const attributes: Record<string, number> = {};
	for ( const [ key, gltf ] of [ [ 'position', 'POSITION' ], [ 'normal', 'NORMAL' ], [ 'skinIndex', 'JOINTS_0' ], [ 'skinWeight', 'WEIGHTS_0' ] ] ) {

		const a = mesh.geometry.getAttribute( key );
		attributes[ gltf ] = attribute( a.array, key === 'skinIndex' ? 5123 : 5126, key === 'skinIndex' || key === 'skinWeight' ? 'VEC4' : 'VEC3', a.count,
			key === 'position' ? { min: bounds.min.toArray(), max: bounds.max.toArray() } : {} );

	}
	const index = mesh.geometry.index!;
	const indices = attribute( index.array, index.array instanceof Uint32Array ? 5125 : 5123, 'SCALAR', index.count );
	const inverse = new Float32Array( bones.length * 16 );
	mesh.skeleton.boneInverses.forEach( ( matrix, i ) => inverse.set( matrix.elements, i * 16 ) );
	const inverseBindMatrices = attribute( inverse, 5126, 'MAT4', bones.length );
	const nodes: object[] = bones.map( ( b ) => ( { name: b.name, translation: b.position.toArray(),
		children: b.children.filter( ( child ) => child instanceof THREE.Bone ).map( ( child ) => bones.indexOf( child as THREE.Bone ) ) } ) );
	nodes.push( { mesh: 0, skin: 0 } );
	const json = { asset: { version: '2.0' }, scene: 0, scenes: [ { nodes: [ 0, nodes.length - 1 ] } ], nodes,
		buffers: [ { byteLength: length } ], bufferViews: views, accessors,
		meshes: [ { primitives: [ { attributes, indices, material: 0 } ] } ],
		materials: [ { pbrMetallicRoughness: { baseColorFactor: [ 0.15, 0.55, 0.8, 1 ], metallicFactor: 0, roughnessFactor: 0.8 } } ],
		skins: [ { joints: bones.map( ( _, i ) => i ), inverseBindMatrices } ] };
	const binary = new Uint8Array( length ); let offset = 0;
	for ( const chunk of chunks ) { binary.set( chunk, offset ); offset += chunk.length; }
	return encodeGlb( json, binary );

}

export async function meshoptHumanoidGlb( extension = 'EXT_meshopt_compression' ) {

	const { MeshoptEncoder } = await import( 'meshoptimizer/encoder' );
	await MeshoptEncoder.ready;
	const data = humanoidGlb();
	const jsonLength = new DataView( data ).getUint32( 12, true );
	const json = JSON.parse( new TextDecoder().decode( new Uint8Array( data, 20, jsonLength ) ) );
	const binary = new Uint8Array( data, 28 + jsonLength );

	const positions = json.accessors[ json.meshes[ 0 ].primitives[ 0 ].attributes.POSITION ];
	const view = json.bufferViews[ positions.bufferView ];
	const stride = 3 * Float32Array.BYTES_PER_ELEMENT;
	const source = binary.subarray( view.byteOffset, view.byteOffset + view.byteLength );
	const compressed = MeshoptEncoder.encodeGltfBuffer( source, positions.count, stride, 'ATTRIBUTES' );

	const packed = new Uint8Array( binary.length + compressed.length );
	packed.set( binary );
	packed.set( compressed, binary.length );
	json.buffers[ 0 ].byteLength = packed.length;
	view.buffer = json.buffers.length;
	view.byteOffset = 0;
	json.buffers.push( { byteLength: view.byteLength, extensions: { [ extension ]: { fallback: true } } } );
	view.extensions = { [ extension ]: {
		buffer: 0, byteOffset: binary.length, byteLength: compressed.length, byteStride: stride,
		count: positions.count, mode: 'ATTRIBUTES',
	} };
	json.extensionsUsed = [ extension ];
	json.extensionsRequired = [ extension ];
	return encodeGlb( json, packed );

}

export function humanoidGltf() {

	const glb = humanoidGlb();
	const jsonLength = new DataView( glb ).getUint32( 12, true );
	const json = JSON.parse( new TextDecoder().decode( new Uint8Array( glb, 20, jsonLength ) ) );
	const binary = new Uint8Array( glb, 28 + jsonLength );
	json.buffers[ 0 ].uri = 'geometry/body%20mesh.bin';
	return { json, binary };

}
