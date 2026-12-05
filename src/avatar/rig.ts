import * as THREE from 'three';

const ALIASES = {
	hips: [ 'hips', 'pelvis' ], head: [ 'head' ],
	leftArm: [ 'leftarm', 'leftupperarm', 'upperarml' ],
	leftForeArm: [ 'leftforearm', 'leftlowerarm', 'forearml', 'lowerarml' ],
	leftHand: [ 'lefthand', 'handl' ],
	rightArm: [ 'rightarm', 'rightupperarm', 'upperarmr' ],
	rightForeArm: [ 'rightforearm', 'rightlowerarm', 'forearmr', 'lowerarmr' ],
	rightHand: [ 'righthand', 'handr' ],
	leftUpLeg: [ 'leftupleg', 'leftupperleg', 'thighl', 'upperlegl' ],
	leftLeg: [ 'leftleg', 'leftlowerleg', 'shinl', 'calfl', 'lowerlegl' ],
	leftFoot: [ 'leftfoot', 'footl' ],
	rightUpLeg: [ 'rightupleg', 'rightupperleg', 'thighr', 'upperlegr' ],
	rightLeg: [ 'rightleg', 'rightlowerleg', 'shinr', 'calfr', 'lowerlegr' ],
	rightFoot: [ 'rightfoot', 'footr' ],
} as const;
export type HumanoidRig = Record<keyof typeof ALIASES, THREE.Bone>;

const jointNames = Object.keys( ALIASES ) as ( keyof HumanoidRig )[];
const jointByAlias = new Map<string, keyof HumanoidRig>();
for ( const joint of jointNames ) for ( const alias of ALIASES[ joint ] ) jointByAlias.set( alias, joint );

function boneName( name: string ) {

	return name.toLowerCase().replace( /^mixamorig\d*[:_]?/, '' ).replace( /[^a-z0-9]/g, '' );

}

function descendant( child: THREE.Object3D, parent: THREE.Object3D ) {

	for ( let node = child.parent; node; node = node.parent ) if ( node === parent ) return true;
	return false;

}

function inferHips( rig: Omit<HumanoidRig, 'hips'> ) {

	// Blender metarigs can call the pelvis 'spine'. Use the deepest shared bone,
	// so a chest or scene root cannot accidentally be selected by name.
	const branches = [ rig.rightUpLeg, rig.leftArm, rig.rightArm, rig.head ];
	for ( let node = rig.leftUpLeg.parent; node; node = node.parent ) {

		if ( node instanceof THREE.Bone && branches.every( ( bone ) => descendant( bone, node ) ) ) return node;

	}
	throw new Error( 'Не найден тазовый узел: голова, руки и ноги должны иметь общую корневую кость.' );

}

export function findHumanoidRig( scene: THREE.Object3D ): HumanoidRig {

	const candidates = new Map<keyof HumanoidRig, Set<THREE.Bone>>();
	const skeletons = new Set<THREE.Skeleton>();
	scene.traverse( ( node ) => {

		if ( node instanceof THREE.SkinnedMesh ) skeletons.add( node.skeleton );

	} );
	for ( const skeleton of skeletons ) for ( const bone of skeleton.bones ) {

		const joint = jointByAlias.get( boneName( bone.name ) );
		if ( ! joint ) continue;
		let matches = candidates.get( joint );
		if ( ! matches ) {

			matches = new Set();
			candidates.set( joint, matches );

		}
		matches.add( bone );

	}
	const rig = {} as HumanoidRig;
	for ( const joint of jointNames ) {

		const matches = candidates.get( joint );
		if ( joint === 'hips' && ! matches ) continue;
		if ( matches?.size !== 1 ) throw new Error( `Не найдена однозначная кость ${joint}. Нужен гуманоидный скелет Mixamo или Blender (см. инструкцию).` );
		rig[ joint ] = matches.values().next().value!;

	}
	rig.hips ??= inferHips( rig );
	const checked = new Set<THREE.Object3D>();
	for ( const bone of Object.values( rig ) ) for ( let node: THREE.Object3D | null = bone; node && ! checked.has( node ); node = node.parent ) {

		checked.add( node );
		const { x, y, z } = node.scale;
		if ( Math.min( x, y, z ) <= 0 || ! Number.isFinite( x + y + z ) || Math.max( x, y, z ) / Math.min( x, y, z ) > 1.0001 ) {

			throw new Error( 'Примените неравномерный или зеркальный масштаб скелета в редакторе перед экспортом GLB.' );

		}

	}
	for ( const side of [ 'left', 'right' ] as const ) {

		for ( const chain of [ [ rig[ `${side}Arm` ], rig[ `${side}ForeArm` ], rig[ `${side}Hand` ] ],
			[ rig[ `${side}UpLeg` ], rig[ `${side}Leg` ], rig[ `${side}Foot` ] ] ] ) {

			if ( ! descendant( chain[ 0 ], rig.hips ) || ! descendant( chain[ 1 ], chain[ 0 ] ) || ! descendant( chain[ 2 ], chain[ 1 ] ) ) {

				throw new Error( 'Некорректная иерархия скелета: руки и ноги должны быть цепочками костей под hips/pelvis.' );

			}

		}

	}
	if ( ! descendant( rig.head, rig.hips ) ) throw new Error( 'Кость head должна быть потомком hips/pelvis.' );
	return rig;

}

// Analytic two-bone IK: no iterative solver, allocations or animation mixer per frame.
// Rest directions are read in world space, so bone roll and A/T poses may differ.
export class LimbIK {

	private start = new THREE.Vector3();
	private middle = new THREE.Vector3();
	private end = new THREE.Vector3();
	private direction = new THREE.Vector3();
	private bend = new THREE.Vector3();
	private joint = new THREE.Vector3();
	private from = new THREE.Vector3();
	private to = new THREE.Vector3();
	private rotationMatrix = new THREE.Matrix4();
	private rotation = new THREE.Quaternion();
	private parentRotation = new THREE.Quaternion();
	private worldRotation = new THREE.Quaternion();

	constructor( readonly upper: THREE.Bone, readonly lower: THREE.Bone, readonly tip: THREE.Bone ) {}

	private aim( bone: THREE.Bone, from: THREE.Vector3, to: THREE.Vector3 ) {

		if ( from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10 ) return;
		this.rotation.setFromUnitVectors( from.normalize(), to.normalize() );
		this.worldRotation.setFromRotationMatrix( this.rotationMatrix.extractRotation( bone.matrixWorld ) );
		this.parentRotation.setFromRotationMatrix( this.rotationMatrix.extractRotation( bone.parent!.matrixWorld ) ).invert();
		bone.quaternion.copy( this.parentRotation ).multiply( this.rotation ).multiply( this.worldRotation );

	}

	solve( target: THREE.Vector3, pole: THREE.Vector3 ) {

		this.tip.updateWorldMatrix( true, false );
		this.start.setFromMatrixPosition( this.upper.matrixWorld );
		this.middle.setFromMatrixPosition( this.lower.matrixWorld );
		this.end.setFromMatrixPosition( this.tip.matrixWorld );
		const upperLength = this.start.distanceTo( this.middle );
		const lowerLength = this.middle.distanceTo( this.end );
		if ( Math.min( upperLength, lowerLength ) < 1e-5 ) return;
		this.direction.subVectors( target, this.start );
		const distance = this.direction.length();
		if ( distance < 1e-6 ) this.direction.set( 0, - 1, 0 );
		else this.direction.divideScalar( distance );
		const minReach = Math.abs( upperLength - lowerLength ) + 1e-6;
		const maxReach = upperLength + lowerLength - 1e-6;
		const reach = THREE.MathUtils.clamp( distance, minReach, maxReach );
		// Project the elbow or knee onto the target axis using the law of cosines.
		const along = ( upperLength ** 2 - lowerLength ** 2 + reach ** 2 ) / ( 2 * reach );
		this.bend.copy( pole ).addScaledVector( this.direction, - pole.dot( this.direction ) );
		if ( this.bend.lengthSq() < 1e-8 ) {

			if ( Math.abs( this.direction.x ) < 0.9 ) this.bend.set( 1, 0, 0 );
			else this.bend.set( 0, 1, 0 );
			this.bend.addScaledVector( this.direction, - this.bend.dot( this.direction ) );

		}
		this.bend.normalize();
		this.joint.copy( this.start ).addScaledVector( this.direction, along )
			.addScaledVector( this.bend, Math.sqrt( Math.max( 0, upperLength ** 2 - along ** 2 ) ) );
		this.aim( this.upper, this.from.subVectors( this.middle, this.start ), this.to.subVectors( this.joint, this.start ) );
		this.tip.updateWorldMatrix( true, false );
		this.middle.setFromMatrixPosition( this.lower.matrixWorld );
		this.end.setFromMatrixPosition( this.tip.matrixWorld );
		this.joint.copy( this.start ).addScaledVector( this.direction, reach );
		this.aim( this.lower, this.from.subVectors( this.end, this.middle ), this.to.subVectors( this.joint, this.middle ) );

	}

}
