import { test, expect } from 'bun:test';
import * as THREE from 'three';
import { findHumanoidRig, LimbIK } from '../src/avatar/rig.ts';
import { AvatarModel, type AvatarFrame } from '../src/avatar/model.ts';
import { POSE } from '../src/render/handPose.ts';
import { AvatarFiles, selectAvatarFiles } from '../src/avatar/files.ts';
import { disposeModels } from '../src/avatar/resources.ts';
import { loadAvatar, validateGlb } from '../src/avatar/load.ts';
import { encodeGlb, humanoidGlb, makeHumanoid, meshoptHumanoidGlb, humanoidGltf } from './helpers/avatar.ts';

const position = ( node: THREE.Object3D ) => node.getWorldPosition( new THREE.Vector3() );
function frame(): AvatarFrame {

	return { headPosition: new THREE.Vector3( 0, 1.65, 0 ), headRotation: new THREE.Quaternion(), headYaw: 0, velocity: new THREE.Vector3(),
		feetY: 0, grounded: true, seated: false, visible: true,
		hands: [ { position: new THREE.Vector3( - 0.3, 1.25, - 0.25 ), quaternion: new THREE.Quaternion(), visible: true },
			{ position: new THREE.Vector3( 0.3, 1.25, - 0.25 ), quaternion: new THREE.Quaternion(), visible: true } ] };

}

test( 'Humanoid: Mixamo and Blender names, hierarchy and missing rig', () => {

	const model = makeHumanoid(), rig = findHumanoidRig( model );
	expect( rig.leftArm.name ).toBe( 'mixamorig:LeftArm' );
	const names = { hips: 'pelvis', head: 'head', leftArm: 'upper_arm.L', leftForeArm: 'forearm.L', leftHand: 'hand.L',
		rightArm: 'upper_arm.R', rightForeArm: 'forearm.R', rightHand: 'hand.R', leftUpLeg: 'thigh.L', leftLeg: 'shin.L',
		leftFoot: 'foot.L', rightUpLeg: 'thigh.R', rightLeg: 'shin.R', rightFoot: 'foot.R' };
	for ( const key of Object.keys( names ) as ( keyof typeof names )[] ) rig[ key ].name = names[ key ];
	expect( findHumanoidRig( model ).leftForeArm ).toBe( rig.leftForeArm );
	rig.leftArm.scale.x = 2;
	expect( () => findHumanoidRig( model ) ).toThrow( 'масштаб' );
	rig.leftArm.scale.x = 1;
	rig.hips.add( rig.leftHand );
	expect( () => findHumanoidRig( model ) ).toThrow( 'иерархия' );
	expect( () => findHumanoidRig( new THREE.Group() ) ).toThrow( 'head' );
	disposeModels( model );

} );

test( 'Humanoid: infers the pelvis from metarig branches with a spine root', () => {

	const model = makeHumanoid();
	const rig = findHumanoidRig( model );
	rig.hips.name = 'spine';
	const chest = new THREE.Bone();
	chest.name = 'spine.001';
	rig.hips.add( chest );
	chest.attach( rig.head );
	chest.attach( rig.leftArm );
	chest.attach( rig.rightArm );
	expect( findHumanoidRig( model ).hips ).toBe( rig.hips );
	rig.hips.name = 'arbitrary-root';
	expect( findHumanoidRig( model ).hips ).toBe( rig.hips );
	model.attach( rig.rightUpLeg );
	expect( () => findHumanoidRig( model ) ).toThrow( 'тазовый' );
	disposeModels( model );

} );

test( 'IK: reaches targets with rotated parents, preserves lengths and clamps unreachable targets', () => {

	for ( const target of [ new THREE.Vector3( 0.3, 0.4, - 0.2 ), new THREE.Vector3( 30, - 20, 10 ), new THREE.Vector3() ] ) {

		const root = new THREE.Group(), upper = new THREE.Bone(), lower = new THREE.Bone(), tip = new THREE.Bone();
		root.rotation.set( 0.2, 0.7, - 0.3 ); root.scale.setScalar( 1.3 );
		const helper = new THREE.Object3D();
		helper.position.x = 0.15;
		helper.rotation.x = 0.3;
		root.add( upper ); upper.add( helper ); helper.add( lower ); lower.add( tip );
		lower.position.x = 0.25; tip.position.x = 0.3;
		root.updateMatrixWorld( true );
		new LimbIK( upper, lower, tip ).solve( target, new THREE.Vector3( 0, - 1, 0 ) );
		expect( position( upper ).distanceTo( position( lower ) ) ).toBeCloseTo( 0.52, 5 );
		expect( position( lower ).distanceTo( position( tip ) ) ).toBeCloseTo( 0.39, 5 );
		if ( target.length() > 0.11 && target.length() < 0.91 ) expect( position( tip ).distanceTo( target ) ).toBeLessThan( 1e-5 );
		expect( position( tip ).length() ).toBeLessThanOrEqual( 0.91 );
		expect( Number.isFinite( tip.matrixWorld.determinant() ) ).toBe( true );

	}

} );

test( 'Avatar: hands reach controllers; head follows pitch, yaw and roll; feet stay on ground', () => {

	const avatar = new AvatarModel( makeHumanoid(), 1.65 ), f = frame();
	avatar.update( 1 / 72, f );
	expect( position( avatar.rig.leftHand ).distanceTo( f.hands[ 0 ].position ) ).toBeLessThan( 0.001 );
	expect( position( avatar.rig.rightHand ).distanceTo( f.hands[ 1 ].position ) ).toBeLessThan( 0.001 );
	// T-pose hands point sideways in the source; they must now point along the controller ray.
	for ( const [ bone, sign ] of [ [ avatar.rig.leftHand, 1 ], [ avatar.rig.rightHand, - 1 ] ] as const ) {

		const direction = new THREE.Vector3( sign, 0, 0 ).applyQuaternion( bone.getWorldQuaternion( new THREE.Quaternion() ) );
		const expectedForward = new THREE.Vector3( 0, 0, - 1 ).applyAxisAngle( new THREE.Vector3( 1, 0, 0 ), POSE.tilt );
		expect( direction.distanceTo( expectedForward ) ).toBeLessThan( 1e-5 );

	}
	const footY = position( avatar.rig.leftFoot ).y;
	f.headPosition.y -= 0.15; // Crouching bends knees, not the ground plane.
	f.headYaw = 0.3;
	f.headRotation.setFromEuler( new THREE.Euler( - 0.25, 0.3, 0.15, 'YXZ' ) );
	avatar.update( 1 / 72, f );
	expect( position( avatar.rig.leftFoot ).y ).toBeCloseTo( footY, 3 );
	const expected = new THREE.Quaternion().setFromAxisAngle( THREE.Object3D.DEFAULT_UP, Math.PI ).premultiply( f.headRotation );
	expect( avatar.rig.head.getWorldQuaternion( new THREE.Quaternion() ).angleTo( expected ) ).toBeLessThan( 1e-5 );
	avatar.dispose();

} );

test( 'Avatar: nested palm joints determine wrist roll independently of bind-pose orientation', () => {

	const model = makeHumanoid();
	const rig = findHumanoidRig( model );
	const references: { wrist: THREE.Bone; middle: THREE.Bone; index: THREE.Bone; pinky: THREE.Bone }[] = [];
	for ( const wrist of [ rig.leftHand, rig.rightHand ] ) {

		wrist.rotation.set( 0.3, - 0.5, 0.8 );
		const palm = new THREE.Bone();
		palm.name = 'palm.02';
		wrist.add( palm );
		const middle = new THREE.Bone(), index = new THREE.Bone(), pinky = new THREE.Bone();
		middle.name = 'f_middle.01'; index.name = 'f_index.01'; pinky.name = 'f_pinky.01';
		middle.position.set( 0, 0.08, 0 );
		index.position.set( - 0.03, 0.075, 0 );
		pinky.position.set( 0.03, 0.07, 0 );
		palm.add( middle, index, pinky );
		references.push( { wrist, middle, index, pinky } );

	}
	const avatar = new AvatarModel( model, 1.65 ), pose = frame();
	const controller = new THREE.Quaternion().setFromEuler( new THREE.Euler( - 0.2, 0.6, - 0.4 ) );
	for ( const hand of pose.hands ) hand.quaternion.copy( controller );
	avatar.update( 1 / 72, pose );
	const tilt = new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 1, 0, 0 ), POSE.tilt );
	const expectedForward = new THREE.Vector3( 0, 0, - 1 ).applyQuaternion( tilt ).applyQuaternion( controller );
	const expectedRadial = new THREE.Vector3( 0, 1, 0 ).applyQuaternion( tilt ).applyQuaternion( controller );
	for ( const { wrist, middle, index, pinky } of references ) {

		const forward = position( middle ).sub( position( wrist ) ).normalize();
		const radial = position( index ).sub( position( pinky ) );
		radial.addScaledVector( forward, - radial.dot( forward ) ).normalize();
		expect( forward.distanceTo( expectedForward ) ).toBeLessThan( 1e-5 );
		expect( radial.distanceTo( expectedRadial ) ).toBeLessThan( 1e-5 );

	}
	avatar.setFirstPerson( false );
	expect( avatar.rig.head.scale.x ).toBeCloseTo( 1 );
	avatar.setFirstPerson( true );
	expect( avatar.rig.head.scale.x ).toBeCloseTo( 0.001 );
	avatar.dispose();

} );

test( 'Avatar: walking, jump, descent, seating, hidden and disconnected hands remain finite', () => {

	const avatar = new AvatarModel( makeHumanoid(), 1.65 ), f = frame();
	avatar.update( 1 / 72, f );
	const standing = avatar.rig.leftLeg.quaternion.clone();
	f.velocity.set( 0, 0, - 3 );
	for ( let i = 0; i < 20; i ++ ) avatar.update( 1 / 72, f );
	expect( avatar.rig.leftLeg.quaternion.angleTo( standing ) ).toBeGreaterThan( 0.01 );
	f.grounded = false; f.velocity.y = 4; f.headPosition.y += 1;
	avatar.update( 1 / 72, f );
	const ascending = avatar.rig.leftLeg.quaternion.clone();
	f.velocity.y = - 4; avatar.update( 1 / 72, f );
	expect( avatar.rig.leftLeg.quaternion.angleTo( ascending ) ).toBeGreaterThan( 0.01 );
	f.seated = true; f.hands[ 0 ].visible = false;
	avatar.update( 1 / 72, f );
	for ( const bone of Object.values( avatar.rig ) ) expect( Number.isFinite( bone.matrixWorld.determinant() ) ).toBe( true );
	f.visible = false; avatar.update( 1 / 72, f ); expect( avatar.group.visible ).toBe( false );
	f.visible = true; f.headYaw += Math.PI; avatar.update( 1 / 72, f );
	expect( avatar.group.rotation.y ).toBeCloseTo( f.headYaw + Math.PI );
	avatar.dispose();

} );

test( 'GLB: loads actual binary skin, rejects external resources, and invalid data', async () => {

	const avatar = await loadAvatar( new Blob( [ humanoidGlb() ] ), 1.65 );
	avatar.update( 1 / 72, frame() );
	expect( avatar.rig.leftHand.name ).toBe( 'mixamorigLeftHand' );
	avatar.dispose();
	expect( () => validateGlb( new ArrayBuffer( 4 ) ) ).toThrow( 'GLB' );
	expect( () => validateGlb( encodeGlb( { buffers: [ { uri: 'https://example.com/model.bin' } ] } ) ) ).toThrow( 'Внешние' );
	expect( () => validateGlb( encodeGlb( { images: [ { uri: '../texture.png' } ] } ) ) ).toThrow( 'Внешние' );
	expect( () => validateGlb( encodeGlb( [] ) ) ).toThrow( 'метаданные' );
	const broken = humanoidGlb(); new DataView( broken ).setUint32( 12, 0xffffffff, true );
	expect( () => validateGlb( broken ) ).toThrow( 'заголовок' );

} );

test( 'GLB: decodes and poses Meshopt skins with either glTF extension name', async () => {

	for ( const extension of [ 'EXT_meshopt_compression', 'KHR_meshopt_compression' ] ) {

		const avatar = await loadAvatar( new Blob( [ await meshoptHumanoidGlb( extension ) ] ), 1.65 );
		try {

			const pose = frame();
			avatar.update( 1 / 72, pose );
			expect( position( avatar.rig.leftHand ).distanceTo( pose.hands[ 0 ].position ) ).toBeLessThan( 0.001 );

		} finally {

			avatar.dispose();

		}

	}

} );

test( 'GLB: imports and animates a humanoid above the previous geometry limits', async () => {

	const avatar = await loadAvatar( new Blob( [ humanoidGlb( 55 ) ] ), 1.65 );
	try {

		const skin = avatar.model.getObjectByProperty( 'isSkinnedMesh', true ) as THREE.SkinnedMesh;
		expect( skin.geometry.getAttribute( 'position' ).count ).toBeGreaterThan( 250_000 );
		expect( skin.geometry.index!.count / 3 ).toBeGreaterThan( 150_000 );
		const pose = frame();
		avatar.update( 1 / 72, pose );
		expect( position( avatar.rig.leftHand ).distanceTo( pose.hands[ 0 ].position ) ).toBeLessThan( 0.001 );

	} finally {

		avatar.dispose();

	}

} );

test( 'glTF: loads embedded data and local companion buffers, reports missing files', async () => {

	const progressEvent = globalThis.ProgressEvent;
	// Three's FileLoader emits browser progress events when it fetches external buffers.
	globalThis.ProgressEvent ??= class extends Event {

		readonly lengthComputable: boolean;
		readonly loaded: number;
		readonly total: number;

		constructor( type: string, init: ProgressEventInit = {} ) {

			super( type );
			this.lengthComputable = init.lengthComputable ?? false;
			this.loaded = init.loaded ?? 0;
			this.total = init.total ?? 0;

		}

	};
	try {

		const { json, binary } = humanoidGltf();
		const blob = new Blob( [ JSON.stringify( json ) ], { type: 'model/gltf+json' } );
		const resources = [ { path: 'kit/geometry/body mesh.bin', blob: new Blob( [ binary ] ) } ];
		const avatar = await loadAvatar( blob, 1.65, { resources, path: 'kit/character.gltf' } );
		avatar.update( 1 / 72, frame() );
		expect( position( avatar.rig.leftHand ).distanceTo( frame().hands[ 0 ].position ) ).toBeLessThan( 0.001 );
		avatar.dispose();
		await expect( loadAvatar( blob, 1.65 ) ).rejects.toThrow( 'body%20mesh.bin' );

		json.buffers[ 0 ].uri = 'data:application/octet-stream;base64,' + Buffer.from( binary ).toString( 'base64' );
		const embedded = await loadAvatar( new Blob( [ JSON.stringify( json ) ] ), 1.65 );
		embedded.dispose();

	} finally {

		globalThis.ProgressEvent = progressEvent;

	}

} );

test( 'glTF files: preserves folder paths, resolves escaped filenames and rejects ambiguous selections', () => {

	const model = new File( [ '{}' ], 'character.gltf' );
	const buffer = new File( [ 'data' ], 'body mesh.bin' );
	expect( selectAvatarFiles( [ buffer, model ] ).name ).toBe( model.name );
	expect( selectAvatarFiles( [ model, buffer ] ).resources?.[ 0 ].blob ).toBe( buffer );
	expect( () => selectAvatarFiles( [ model, new File( [ '' ], 'second.glb' ) ] ) ).toThrow( 'одну' );
	const files = new AvatarFiles( [
		{ path: 'kit/a/albedo +#.png', blob: buffer },
		{ path: 'kit/b/albedo +#.png', blob: model },
	], 'kit/character.gltf' );
	expect( files.find( './a/albedo%20+%23.png' ) ).toBe( buffer );
	expect( () => files.find( 'textures/albedo%20+%23.png' ) ).toThrow( 'однозначный' );
	expect( () => files.find( 'https://example.com/albedo.png' ) ).toThrow( 'локальные' );
	files.dispose();
	const flat = new AvatarFiles( [ { path: buffer.name, blob: buffer } ], model.name );
	expect( flat.find( 'geometry/body%20mesh.bin' ) ).toBe( buffer );
	flat.dispose();

} );

test( 'Disposal releases shared GPU resources exactly once', () => {

	const group = new THREE.Group(), geometry = new THREE.BoxGeometry(), texture = new THREE.Texture();
	const material = new THREE.MeshBasicMaterial( { map: texture } );
	let geometries = 0, materials = 0, textures = 0;
	geometry.addEventListener( 'dispose', () => geometries ++ ); material.addEventListener( 'dispose', () => materials ++ ); texture.addEventListener( 'dispose', () => textures ++ );
	const secondScene = new THREE.Group();
	group.add( new THREE.Mesh( geometry, material ) );
	secondScene.add( new THREE.Line( geometry, material ) );
	disposeModels( group, secondScene );
	expect( [ geometries, materials, textures ] ).toEqual( [ 1, 1, 1 ] );

} );
