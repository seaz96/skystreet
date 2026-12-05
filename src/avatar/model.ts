import * as THREE from 'three';
import { disposeModels } from './resources.ts';
import { findHumanoidRig, LimbIK } from './rig.ts';

interface HandPose {
	position: THREE.Vector3;
	quaternion: THREE.Quaternion;
	visible: boolean;
}

export interface AvatarFrame {
	headPosition: THREE.Vector3;
	headRotation: THREE.Quaternion;
	headYaw: number;
	hands: readonly [ HandPose, HandPose ];
	velocity: THREE.Vector3;
	feetY: number;
	grounded: boolean;
	seated: boolean;
	visible: boolean;
}

const MODEL_FORWARD = new THREE.Vector3( 0, 0, 1 );
const CONTROLLER_FORWARD = new THREE.Vector3( 0, 0, - 1 );
const FACE_CAMERA_FORWARD = new THREE.Quaternion().setFromAxisAngle( THREE.Object3D.DEFAULT_UP, Math.PI );
const SIDES = [ 0, 1 ] as const;

interface AvatarSide {
	arm: LimbIK;
	leg: LimbIK;
	footOffset: THREE.Vector3;
	footRotation: THREE.Quaternion;
	wristRotation: THREE.Quaternion;
	elbowPole: THREE.Vector3;
}

function wristAlignment( arm: LimbIK ) {

	// Use a finger bone when available, since a wrist can be bent in the bind pose.
	const finger = arm.tip.children.find( ( child ) => child instanceof THREE.Bone && /middle/i.test( child.name ) );
	const direction = arm.tip.getWorldPosition( new THREE.Vector3() );
	const reference = ( finger ?? arm.lower ).getWorldPosition( new THREE.Vector3() );
	direction.sub( reference );
	if ( finger ) direction.negate();
	if ( direction.lengthSq() < 1e-10 ) direction.copy( CONTROLLER_FORWARD );
	return new THREE.Quaternion().setFromUnitVectors( direction.normalize(), CONTROLLER_FORWARD )
		.multiply( arm.tip.getWorldQuaternion( new THREE.Quaternion() ) );

}

export class AvatarModel {

	readonly group = new THREE.Group();
	readonly rig;
	private rest;
	private sides;
	private eyeOffset = new THREE.Vector3();
	private headAlignment = new THREE.Quaternion();
	private stepDirection = new THREE.Vector3();
	private offset = new THREE.Vector3();
	private target = new THREE.Vector3();
	private pole = new THREE.Vector3();
	private rotation = new THREE.Quaternion();
	private parentRotation = new THREE.Quaternion();
	private phase = 0;
	private speed = 0;
	private bodyYaw: number | null = null;

	constructor( readonly model: THREE.Group, eyeHeight: number ) {

		this.group.name = 'player-avatar';
		this.rig = findHumanoidRig( model );
		this.group.add( model );
		model.updateMatrixWorld( true );
		const bounds = new THREE.Box3().setFromObject( model );
		const height = bounds.max.y - bounds.min.y;
		this.rig.head.getWorldPosition( this.eyeOffset );
		this.eyeOffset.y += height * 0.06;
		this.eyeOffset.z += height * 0.025; // glTF humanoids face +Z
		const measuredEyeHeight = this.eyeOffset.y - bounds.min.y;
		if ( ! Number.isFinite( height + measuredEyeHeight ) || height < 1e-5 || measuredEyeHeight < height * 0.4 ) {

			throw new Error( 'Модель должна стоять вертикально, головой вверх (+Y), в исходной A- или T-позе.' );

		}
		const scale = eyeHeight / measuredEyeHeight;
		this.group.scale.setScalar( scale );
		this.eyeOffset.multiplyScalar( scale );
		this.group.updateMatrixWorld( true );
		const rig = this.rig;
		this.sides = ( [ 'left', 'right' ] as const ).map( ( side, index ): AvatarSide => {

			const arm = new LimbIK( rig[ `${side}Arm` ], rig[ `${side}ForeArm` ], rig[ `${side}Hand` ] );
			const leg = new LimbIK( rig[ `${side}UpLeg` ], rig[ `${side}Leg` ], rig[ `${side}Foot` ] );
			for ( const limb of [ arm, leg ] ) this.validateLimb( limb, eyeHeight * 0.01 );

			const footOffset = leg.tip.getWorldPosition( new THREE.Vector3() );
			footOffset.y -= bounds.min.y * scale;
			return {
				arm, leg, footOffset,
				footRotation: leg.tip.getWorldQuaternion( new THREE.Quaternion() ),
				wristRotation: wristAlignment( arm ),
				elbowPole: new THREE.Vector3( index === 0 ? 1 : - 1, - 1, - 0.4 ),
			};

		} );
		rig.head.getWorldQuaternion( this.headAlignment ).premultiply( FACE_CAMERA_FORWARD );
		this.rest = Object.values( rig ).map( ( bone ) => ( { bone, quaternion: bone.quaternion.clone() } ) );
		// The local player's head must not enclose either desktop or XR cameras.
		rig.head.scale.multiplyScalar( 0.001 );
		model.traverse( ( node ) => {

			// Imported bounds describe the bind pose, not the IK pose.
			if ( node instanceof THREE.SkinnedMesh ) node.frustumCulled = false;

		} );

	}

	private validateLimb( { upper, lower, tip }: LimbIK, minLength: number ) {

		lower.getWorldPosition( this.target );
		const upperLength = upper.getWorldPosition( this.offset ).distanceTo( this.target );
		const lowerLength = tip.getWorldPosition( this.offset ).distanceTo( this.target );
		if ( ! Number.isFinite( upperLength + lowerLength ) || Math.min( upperLength, lowerLength ) < minLength ) {

			throw new Error( 'Слишком короткие сегменты рук или ног: проверьте скелет модели.' );

		}

	}

	private orient( bone: THREE.Bone, worldRotation: THREE.Quaternion ) {

		bone.parent!.getWorldQuaternion( this.parentRotation ).invert();
		bone.quaternion.copy( this.parentRotation ).multiply( worldRotation );

	}

	private poseLeg( side: AvatarSide, frame: AvatarFrame, step: number ) {

		const { quaternion, position } = this.group;
		const { leg, footOffset, footRotation } = side;
		this.target.copy( footOffset ).applyQuaternion( quaternion ).add( position );
		if ( frame.seated ) {

			this.target.add( this.offset.set( 0, 0.35, 0.4 ).applyQuaternion( quaternion ) );

		} else if ( frame.grounded ) {

			const lift = Math.max( 0, step ) * Math.min( 0.13, this.speed * 0.035 );
			this.target.y = frame.feetY + footOffset.y + lift;
			this.target.addScaledVector( this.stepDirection, step );

		} else {

			// Tuck on ascent and extend on descent.
			const lift = frame.velocity.y > 0 ? 0.22 : 0.08;
			this.target.add( this.offset.set( 0, lift, - 0.15 ).applyQuaternion( quaternion ) );

		}
		leg.solve( this.target, this.pole.copy( MODEL_FORWARD ).applyQuaternion( quaternion ) );
		this.orient( leg.tip, this.rotation.copy( quaternion ).multiply( footRotation ) );

	}

	private poseArm( side: AvatarSide, hand: HandPose ) {

		const { arm, elbowPole, wristRotation } = side;
		const { quaternion } = this.group;
		if ( hand.visible ) this.target.copy( hand.position );
		else {

			arm.upper.getWorldPosition( this.target );
			this.target.add( this.offset.set( 0, - 0.5, 0.1 ).applyQuaternion( quaternion ) );

		}
		arm.solve( this.target, this.pole.copy( elbowPole ).applyQuaternion( quaternion ) );
		if ( hand.visible ) this.orient( arm.tip, this.rotation.copy( hand.quaternion ).multiply( wristRotation ) );

	}

	update( dt: number, frame: AvatarFrame ) {

		this.group.visible = frame.visible;
		if ( ! frame.visible ) {

			this.bodyYaw = null;
			return;

		}

		dt = THREE.MathUtils.clamp( dt, 0, 0.1 );
		this.bodyYaw ??= frame.headYaw;
		const yawDelta = frame.headYaw - this.bodyYaw;
		const shortestTurn = Math.atan2( Math.sin( yawDelta ), Math.cos( yawDelta ) );
		this.bodyYaw += shortestTurn * ( 1 - Math.exp( - dt * 10 ) );
		this.group.rotation.y = this.bodyYaw + Math.PI;
		this.offset.copy( this.eyeOffset ).applyQuaternion( this.group.quaternion );
		this.group.position.copy( frame.headPosition ).sub( this.offset );

		for ( const pose of this.rest ) pose.bone.quaternion.copy( pose.quaternion );
		this.orient( this.rig.head, this.rotation.copy( frame.headRotation ).multiply( this.headAlignment ) );

		const { x, z } = frame.velocity;
		const horizontalSpeed = Math.hypot( x, z );
		this.speed = THREE.MathUtils.damp( this.speed, Math.min( 7, horizontalSpeed ), 12, dt );
		if ( frame.grounded ) this.phase = ( this.phase + dt * this.speed * 4 ) % ( Math.PI * 2 );
		const stride = horizontalSpeed > 0 && this.speed > 0.01 ? Math.min( 0.28, this.speed * 0.07 ) / horizontalSpeed : 0;
		this.stepDirection.set( x * stride, 0, z * stride );
		const step = Math.sin( this.phase );
		for ( const index of SIDES ) {

			const side = this.sides[ index ];
			this.poseLeg( side, frame, index === 0 ? step : - step );
			this.poseArm( side, frame.hands[ index ] );

		}
		// The solver updates joint paths on demand. Publish the completed pose once.
		this.group.updateMatrixWorld( true );

	}

	dispose() {

		disposeModels( this.model );
		this.group.removeFromParent();

	}

}
